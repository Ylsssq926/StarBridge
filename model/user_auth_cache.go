package model

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/common"

	"gorm.io/gorm"
)

// User auth cache fencing uses three Redis keys per user: the cached user
// hash, a short-lived pending fence published before a restrictive database
// transaction, and a monotonic committed version floor published after
// commit. Cache writes below either floor are rejected, readers below the
// effective floor fall back to the database, and the pending fence outlives
// every user-hash TTL so a rolled-back transaction heals without allowing a
// stale snapshot to re-authorize the user.

var ErrUserAuthCachePending = errors.New("user authentication state update is pending")

var ErrUserAuthVersionConflict = errors.New("user authentication version update conflicted")

// Fence and version keys use the user cache key as their hash tag so the
// cache fill script and the floor MGET stay in one slot on sharded Redis.
func getUserAuthFenceKey(userId int) string {
	return fmt.Sprintf("auth:user:fence:{%s}", getUserCacheKey(userId))
}

func getUserAuthVersionKey(userId int) string {
	return fmt.Sprintf("auth:user:version:{%s}", getUserCacheKey(userId))
}

// A pending fence only covers the interval between publishing the next
// version and the surrounding database transaction reaching a decision. Its
// TTL must outlive every user hash that could have been populated before the
// fence, while still allowing an automatically rolled-back transaction to
// recover without an operator repairing Redis.
func userAuthFenceTTLSeconds() int {
	cacheTTL := userCacheTTLSeconds()
	extra := max(cacheTTL, 60)
	return cacheTTL + extra
}

func writeUserCache(user *UserBase, includeQuota bool) error {
	if user == nil || user.Id <= 0 || !common.RedisEnabled {
		return nil
	}
	if user.AuthVersion <= 0 || user.AffiliateWalletCreditVersion < 0 || user.AffiliateWalletCreditHydratedVersion < 0 || user.AffiliateWalletCreditHydratedVersion > user.AffiliateWalletCreditVersion {
		return fmt.Errorf("invalid user cache version")
	}
	incoming := *user
	incoming.CacheSchema = userCacheSchemaVersion
	cacheKey := getUserCacheKey(user.Id)
	cachedFields, err := common.RDB.HGetAll(context.Background(), cacheKey).Result()
	if err != nil {
		return err
	}
	exists := len(cachedFields) > 0
	var cachedCreditVersion, cachedHydratedVersion int64
	cachedMAC := ""
	if exists {
		cachedID, parseErr := strconv.Atoi(cachedFields["Id"])
		if parseErr != nil || cachedID != user.Id {
			return ErrUserAuthCachePending
		}
		if value := cachedFields["AffiliateWalletCreditVersion"]; value != "" {
			cachedCreditVersion, err = strconv.ParseInt(value, 10, 64)
			if err != nil || cachedCreditVersion < 0 {
				return ErrUserAuthCachePending
			}
		}
		if value := cachedFields["AffiliateWalletCreditHydratedVersion"]; value != "" {
			cachedHydratedVersion, err = strconv.ParseInt(value, 10, 64)
			if err != nil || cachedHydratedVersion < 0 {
				return ErrUserAuthCachePending
			}
		}
		cachedMAC = cachedFields["CacheMAC"]
		creditFloor, err := affiliateWalletCreditVersionFloor(user.Id)
		if err != nil {
			return err
		}
		if creditFloor > cachedCreditVersion || cachedCreditVersion > incoming.AffiliateWalletCreditVersion || cachedHydratedVersion > cachedCreditVersion {
			return ErrUserAuthCachePending
		}
		incoming.AffiliateWalletCreditVersion = cachedCreditVersion
		incoming.AffiliateWalletCreditHydratedVersion = cachedHydratedVersion
	} else {
		incoming.AffiliateWalletCreditHydratedVersion = incoming.AffiliateWalletCreditVersion
	}
	if !includeQuota && !exists {
		return nil
	}
	includeQuotaArg := "0"
	if includeQuota {
		includeQuotaArg = "1"
	}
	ttl := userCacheTTLSeconds()
	incoming.CacheExpiresAt = time.Now().Add(time.Duration(ttl) * time.Second).UnixMilli()
	mac, err := incoming.cacheMAC()
	if err != nil {
		return err
	}
	expectedExists, expectedCreditVersion, expectedMAC := "0", int64(0), ""
	if exists {
		expectedExists, expectedCreditVersion, expectedMAC = "1", cachedCreditVersion, cachedMAC
	}
	const script = `
local incomingAuth = tonumber(ARGV[1])
local pending = tonumber(redis.call('GET', KEYS[2]) or '0')
local committed = tonumber(redis.call('GET', KEYS[3]) or '0')
local currentAuth = tonumber(redis.call('HGET', KEYS[1], 'AuthVersion') or '0')
if pending > incomingAuth or committed > incomingAuth or currentAuth > incomingAuth then return 0 end
local exists = redis.call('EXISTS', KEYS[1])
if (exists == 1 and ARGV[17] ~= '1') or (exists == 0 and ARGV[17] == '1') then return 0 end
if exists == 1 then
  if (redis.call('HGET', KEYS[1], 'CacheMAC') or '') ~= ARGV[18]
    or tonumber(redis.call('HGET', KEYS[1], 'AffiliateWalletCreditVersion') or '-1') ~= tonumber(ARGV[19]) then return 0 end
end
local creditFloor = tonumber(redis.call('GET', KEYS[4]) or '0')
local creditVersion = tonumber(ARGV[16])
if creditFloor > creditVersion then return 0 end
local currentQuota = redis.call('HGET', KEYS[1], 'Quota')
if exists == 1 and (not currentQuota or not string.match(currentQuota, '^-?%d+$')) then
  if ARGV[10] == '1' then currentQuota = ARGV[11] else return 0 end
end
if exists == 0 and ARGV[10] == '1' then currentQuota = ARGV[11] end
if committed < incomingAuth then redis.call('SET', KEYS[3], ARGV[1]) end
if creditFloor < creditVersion then redis.call('SET', KEYS[4], ARGV[16]) end
if pending > 0 and pending <= incomingAuth then redis.call('DEL', KEYS[2]) end
redis.call('HSET', KEYS[1],
  'Id', ARGV[2], 'Group', ARGV[3], 'Email', ARGV[4],
  'Status', ARGV[5], 'Role', ARGV[6], 'Username', ARGV[7],
  'Setting', ARGV[8], 'AuthVersion', ARGV[1], 'CacheSchema', ARGV[9],
  'Quota', currentQuota, 'CacheExpiresAt', ARGV[13], 'CacheMAC', ARGV[14],
  'AffiliateWalletTracked', ARGV[15], 'AffiliateWalletCreditVersion', ARGV[16],
  'AffiliateWalletCreditHydratedVersion', ARGV[20])
redis.call('EXPIRE', KEYS[1], ARGV[12])
return 1`
	result, err := common.RDB.Eval(context.Background(), script,
		[]string{getUserCacheKey(incoming.Id), getUserAuthFenceKey(incoming.Id), getUserAuthVersionKey(incoming.Id), affiliateWalletCreditVersionKey(incoming.Id)},
		incoming.AuthVersion, incoming.Id, incoming.Group, incoming.Email, incoming.Status, incoming.Role,
		incoming.Username, incoming.Setting, incoming.CacheSchema, includeQuotaArg, incoming.Quota, ttl,
		incoming.CacheExpiresAt, mac, incoming.AffiliateWalletTracked, incoming.AffiliateWalletCreditVersion,
		expectedExists, expectedMAC, expectedCreditVersion, incoming.AffiliateWalletCreditHydratedVersion,
	).Int()
	if err != nil {
		return err
	}
	if result == 0 {
		return ErrUserAuthCachePending
	}
	return nil
}

func getUserAuthVersionFloor(userId int) (int64, error) {
	if !common.RedisEnabled {
		return 0, nil
	}
	values, err := common.RDB.MGet(context.Background(), getUserAuthFenceKey(userId), getUserAuthVersionKey(userId)).Result()
	if err != nil {
		return 0, err
	}
	var floor int64
	for _, value := range values {
		if value == nil {
			continue
		}
		parsed, err := strconv.ParseInt(fmt.Sprint(value), 10, 64)
		if err != nil {
			return 0, err
		}
		if parsed > floor {
			floor = parsed
		}
	}
	return floor, nil
}

// SetUserAuthVersionFence publishes a fail-closed version before a restrictive
// database update. Pending fences expire only after every pre-existing user
// hash must have expired; a committed update is promoted separately to a
// permanent monotonic version floor.
func SetUserAuthVersionFence(userId int, authVersion int64) error {
	if !common.RedisEnabled {
		return nil
	}
	if userId <= 0 || authVersion <= 0 {
		return fmt.Errorf("invalid user auth fence")
	}
	const script = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local incoming = tonumber(ARGV[1])
if current < incoming then
  redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
elseif current == incoming then
  redis.call('EXPIRE', KEYS[1], ARGV[2])
elseif redis.call('TTL', KEYS[1]) < 0 then
  redis.call('EXPIRE', KEYS[1], ARGV[2])
end
return 1`
	return common.RDB.Eval(context.Background(), script, []string{getUserAuthFenceKey(userId)}, authVersion, userAuthFenceTTLSeconds()).Err()
}

// publishCommittedUserAuthVersion records the durable lower bound used to
// reject an arbitrarily delayed cache fill after a committed security change.
// It also removes this transaction's now-obsolete pending fence.
func publishCommittedUserAuthVersion(userId int, authVersion int64) error {
	if !common.RedisEnabled {
		return nil
	}
	if userId <= 0 || authVersion <= 0 {
		return fmt.Errorf("invalid committed user auth version")
	}
	const script = `
local incoming = tonumber(ARGV[1])
local committed = tonumber(redis.call('GET', KEYS[1]) or '0')
local pending = tonumber(redis.call('GET', KEYS[2]) or '0')
if committed < incoming then
  redis.call('SET', KEYS[1], ARGV[1])
end
if pending > 0 and pending <= incoming then
  redis.call('DEL', KEYS[2])
end
return 1`
	return common.RDB.Eval(context.Background(), script,
		[]string{getUserAuthVersionKey(userId), getUserAuthFenceKey(userId)}, authVersion,
	).Err()
}

// IncrementUserAuthVersionWithTx locks the user, publishes the next deny
// fence, then persists the version in the caller's transaction. Unscoped is
// intentional so the same fail-closed path also covers hard deletion of an
// already soft-deleted user.
func IncrementUserAuthVersionWithTx(tx *gorm.DB, userId int) (int64, error) {
	if tx == nil || userId <= 0 {
		return 0, fmt.Errorf("invalid user auth version update")
	}
	for range 3 {
		var user User
		if err := lockForUpdate(tx.Unscoped()).Select("id", "auth_version").Where("id = ?", userId).First(&user).Error; err != nil {
			return 0, err
		}
		current := max(user.AuthVersion, 1)
		next := current + 1
		if err := SetUserAuthVersionFence(userId, next); err != nil {
			return 0, err
		}
		result := tx.Unscoped().Model(&User{}).
			Where("id = ? AND auth_version = ?", userId, user.AuthVersion).
			Update("auth_version", next)
		if result.Error != nil {
			return 0, result.Error
		}
		if result.RowsAffected == 1 {
			return next, nil
		}
	}
	return 0, ErrUserAuthVersionConflict
}

// BumpUserAuthVersion is the transaction-owning variant used by password,
// role, status and security-factor changes outside another transaction.
func BumpUserAuthVersion(userId int) (int64, error) {
	var next int64
	if err := DB.Transaction(func(tx *gorm.DB) error {
		var err error
		next, err = IncrementUserAuthVersionWithTx(tx, userId)
		return err
	}); err != nil {
		return 0, err
	}
	if err := PublishUserAuthCache(userId); err != nil {
		return next, err
	}
	return next, nil
}

// PublishUserAuthCache refreshes user metadata from the database. Quota stays
// under the atomic quota-delta paths.
func PublishUserAuthCache(userId int) error {
	if !common.RedisEnabled {
		return nil
	}
	if userId <= 0 {
		return fmt.Errorf("invalid user id")
	}
	authoritative, err := GetUserById(userId, false)
	if err != nil {
		return err
	}
	// Group and profile updates keep the same authentication version. Re-read
	// after publishing so a delayed refresh repairs any newer metadata it replaced.
	for range 3 {
		if err := updateUserCache(*authoritative); err != nil {
			return err
		}
		verified, err := GetUserById(userId, false)
		if err != nil {
			return err
		}
		previousBase, verifiedBase := authoritative.ToBaseUser(), verified.ToBaseUser()
		previousBase.Quota, verifiedBase.Quota = 0, 0
		if *previousBase == *verifiedBase {
			return nil
		}
		authoritative = verified
	}
	if err := updateUserCache(*authoritative); err != nil {
		return err
	}
	return fmt.Errorf("user metadata changed repeatedly during cache refresh")
}

// InitializeUserAuthVersions must run after AutoMigrate when upgrading an
// existing database. It is idempotent and portable across all supported DBs.
func InitializeUserAuthVersions() error {
	return DB.Model(&User{}).Where("auth_version IS NULL OR auth_version < ?", 1).Update("auth_version", 1).Error
}
