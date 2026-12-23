package model

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/go-redis/redis/v8"

	"github.com/gin-gonic/gin"
)

const userCacheSchemaVersion = 5

type UserBase struct {
	AffiliateWalletTracked               bool   `json:"-"`
	AffiliateWalletCreditVersion         int64  `json:"-"`
	AffiliateWalletCreditHydratedVersion int64  `json:"-"`
	Id                                   int    `json:"id"`
	Group                                string `json:"group"`
	Email                                string `json:"email"`
	Quota                                int    `json:"quota"`
	Status                               int    `json:"status"`
	Role                                 int    `json:"role"`
	Username                             string `json:"username"`
	Setting                              string `json:"setting"`
	AuthVersion                          int64  `json:"-"`
	CacheSchema                          int    `json:"-"`
	CacheExpiresAt                       int64  `json:"-"`
	CacheMAC                             string `json:"-"`
}

func (user UserBase) cacheMAC() (string, error) {
	user.Quota = 0
	return authCacheMAC(getUserCacheKey(user.Id), struct {
		User                                 UserBase
		AuthVersion                          int64
		AffiliateWalletCreditVersion         int64
		AffiliateWalletCreditHydratedVersion int64
		CacheSchema                          int
		CacheExpiresAt                       int64
	}{user, user.AuthVersion, user.AffiliateWalletCreditVersion, user.AffiliateWalletCreditHydratedVersion, user.CacheSchema, user.CacheExpiresAt})
}

func (user *UserBase) WriteContext(c *gin.Context) {
	common.SetContextKey(c, constant.ContextKeyUserGroup, user.Group)
	common.SetContextKey(c, constant.ContextKeyUserQuota, user.Quota)
	common.SetContextKey(c, constant.ContextKeyUserStatus, user.Status)
	common.SetContextKey(c, constant.ContextKeyUserEmail, user.Email)
	common.SetContextKey(c, constant.ContextKeyUserName, user.Username)
	common.SetContextKey(c, constant.ContextKeyUserSetting, user.GetSetting())
}

func (user *UserBase) GetSetting() dto.UserSetting {
	setting := dto.UserSetting{}
	if user.Setting != "" {
		err := common.Unmarshal([]byte(user.Setting), &setting)
		if err != nil {
			common.SysLog(common.LogText("failed to unmarshal setting: %s", err.Error()))
		}
	}
	return setting
}

// getUserCacheKey returns the key for user cache
func getUserCacheKey(userId int) string {
	return fmt.Sprintf("user:%d", userId)
}

func userCacheTTLSeconds() int {
	ttl := common.RedisKeyCacheSeconds()
	if ttl <= 0 {
		return 60
	}
	return ttl
}

// invalidateUserCache clears user cache
func invalidateUserCache(userId int) error {
	if !common.RedisEnabled {
		return nil
	}
	return common.RedisDelKey(getUserCacheKey(userId))
}

func affiliateWalletCreditVersionFloor(userID int) (int64, error) {
	if !common.RedisEnabled {
		return 0, nil
	}
	version, err := common.RDB.Get(context.Background(), affiliateWalletCreditVersionKey(userID)).Int64()
	if err == redis.Nil {
		return 0, nil
	}
	return version, err
}

func populateUserCache(user User) error {
	if !common.RedisEnabled {
		return nil
	}
	return writeUserCache(user.ToBaseUser(), true)
}

// updateUserCache refreshes non-quota user cache fields.
// Quota is maintained by atomic quota delta paths and must not be overwritten
// by stale user snapshots from profile/settings updates.
func updateUserCache(user User) error {
	if !common.RedisEnabled {
		return nil
	}
	return writeUserCache(user.ToBaseUser(), false)
}

// GetUserCache gets complete user cache from hash
func GetUserCache(userId int) (*UserBase, error) {
	// Try getting from Redis first
	userCache, err := cacheGetUserBase(userId)
	if err == nil {
		return userCache, nil
	}

	// Redis misses and read failures both fall back to the shared database. A
	// version fence newer than the database is the one exception: allowing that
	// snapshot would re-authorize a user while a restrictive update is pending.
	user, err := GetUserById(userId, false)
	if err != nil {
		return nil, err
	}
	if common.RedisEnabled {
		floor, floorErr := getUserAuthVersionFloor(userId)
		if floorErr == nil && floor > user.AuthVersion {
			return nil, ErrUserAuthCachePending
		}
		creditFloor, creditFloorErr := affiliateWalletCreditVersionFloor(userId)
		if creditFloorErr != nil {
			return nil, creditFloorErr
		}
		if creditFloor > user.AffiliateWalletCreditVersion {
			return nil, ErrUserAuthCachePending
		}
		if err := populateUserCache(*user); err != nil {
			if errors.Is(err, ErrUserAuthCachePending) {
				return nil, err
			}
			common.SysLog(common.LogText("failed to synchronously populate user cache: %s", err.Error()))
		}
	}
	return user.ToBaseUser(), nil
}

func cacheGetUserBase(userId int) (*UserBase, error) {
	if !common.RedisEnabled {
		return nil, fmt.Errorf("redis is not enabled")
	}
	var userCache UserBase
	// Try getting from Redis first
	err := common.RedisHGetObj(getUserCacheKey(userId), &userCache)
	if err != nil {
		return nil, err
	}
	if userCache.Id != userId || userCache.CacheSchema != userCacheSchemaVersion || userCache.AuthVersion <= 0 {
		return nil, fmt.Errorf("user cache schema is stale")
	}
	mac, err := userCache.cacheMAC()
	if err != nil || !validAuthCacheMAC(mac, userCache.CacheMAC, userCache.CacheExpiresAt) {
		return nil, fmt.Errorf("user cache integrity check failed")
	}
	floor, err := getUserAuthVersionFloor(userId)
	if err != nil {
		return nil, err
	}
	if floor > userCache.AuthVersion {
		return nil, ErrUserAuthCachePending
	}
	creditVersion, err := affiliateWalletCreditVersionFloor(userId)
	if err != nil {
		return nil, err
	}
	if creditVersion > userCache.AffiliateWalletCreditVersion {
		return nil, ErrUserAuthCachePending
	}
	return &userCache, nil
}

// Add atomic quota operations using hash fields.
// 通过守卫式 Lua 脚本执行：哈希不存在时直接跳过（下次读取会从数据库水合），
// 不会像裸 HINCRBY 那样创建只含 Quota 字段的残缺哈希。
func cacheIncrUserQuota(userId int, delta int64) error {
	if !common.RedisEnabled {
		return nil
	}
	_, err := cacheApplyUserQuotaDelta(userId, delta)
	return err
}

func affiliateWalletCreditReceiptField(receipt AffiliateWalletCreditReceipt) string {
	return fmt.Sprintf("AffiliateWalletCreditReceipt:%d:%d", receipt.Version, receipt.ID)
}

func affiliateWalletCreditReceiptIdentity(receipt AffiliateWalletCreditReceipt) string {
	return common.GenerateHMACWithKey([]byte("affiliate-wallet-credit-receipt:"+common.CryptoSecret), fmt.Sprintf("%d:%d:%d:%s:%d", receipt.UserID, receipt.ID, receipt.Version, receipt.BusinessKey, receipt.Quota))
}

func readAffiliateWalletCreditCache(userID int) (*UserBase, bool, error) {
	var cached UserBase
	err := common.RedisHGetObj(getUserCacheKey(userID), &cached)
	if err != nil {
		exists, existsErr := common.RDB.Exists(context.Background(), getUserCacheKey(userID)).Result()
		if existsErr != nil {
			return nil, false, existsErr
		}
		if exists == 0 {
			return nil, false, nil
		}
		return nil, true, err
	}
	if cached.Id != userID {
		return nil, true, ErrUserAuthCachePending
	}
	return &cached, true, nil
}

func applyAffiliateWalletCreditCache(receipt AffiliateWalletCreditReceipt, cached *UserBase) error {
	if cached == nil || receipt.ID <= 0 || receipt.UserID <= 0 || receipt.Version <= 0 || receipt.Quota <= 0 {
		return ErrAffiliateInvalid
	}
	updated := *cached
	updated.AffiliateWalletCreditVersion = receipt.Version
	updated.AffiliateWalletCreditHydratedVersion = max(updated.AffiliateWalletCreditHydratedVersion, receipt.Version)
	updated.CacheExpiresAt = time.Now().Add(time.Duration(userCacheTTLSeconds()) * time.Second).UnixMilli()
	mac, err := updated.cacheMAC()
	if err != nil {
		return err
	}
	const script = `
local userId = tonumber(redis.call('HGET', KEYS[1], 'Id') or '0')
if userId ~= tonumber(ARGV[1]) or redis.call('HGET', KEYS[1], 'CacheSchema') ~= ARGV[2] then return -1 end
local floor = tonumber(redis.call('GET', KEYS[2]) or '0')
if floor > tonumber(ARGV[3]) then return -1 end
local current = tonumber(redis.call('HGET', KEYS[1], 'AffiliateWalletCreditVersion') or '0')
local marker = redis.call('HGET', KEYS[1], ARGV[8])
if marker then
  if marker == ARGV[9] and current >= tonumber(ARGV[3]) then return 1 end
  return -2
end
if current ~= tonumber(ARGV[4]) or redis.call('HGET', KEYS[1], 'CacheMAC') ~= ARGV[5] then return -1 end
local hydrated = tonumber(redis.call('HGET', KEYS[1], 'AffiliateWalletCreditHydratedVersion') or '0')
if current >= tonumber(ARGV[3]) then
  if hydrated < tonumber(ARGV[3]) then return -1 end
  redis.call('HSET', KEYS[1], ARGV[8], ARGV[9])
  redis.call('EXPIRE', KEYS[1], ARGV[10])
  return 1
end
if tonumber(ARGV[3]) ~= current + 1 then return -1 end
local quota = tonumber(redis.call('HGET', KEYS[1], 'Quota'))
local delta = tonumber(ARGV[6])
if quota == nil or delta == nil or quota + delta > tonumber(ARGV[11]) or quota + delta < -tonumber(ARGV[11]) then return -1 end
redis.call('HINCRBY', KEYS[1], 'Quota', delta)
redis.call('HSET', KEYS[1],
  'AffiliateWalletCreditVersion', ARGV[3],
  'AffiliateWalletCreditHydratedVersion', ARGV[13],
  'CacheExpiresAt', ARGV[7],
  'CacheMAC', ARGV[12],
  ARGV[8], ARGV[9])
if floor < tonumber(ARGV[3]) then redis.call('SET', KEYS[2], ARGV[3]) end
redis.call('EXPIRE', KEYS[1], ARGV[10])
return 1`
	result, err := common.RDB.Eval(context.Background(), script,
		[]string{getUserCacheKey(receipt.UserID), affiliateWalletCreditVersionKey(receipt.UserID)}, receipt.UserID, userCacheSchemaVersion, receipt.Version,
		cached.AffiliateWalletCreditVersion, cached.CacheMAC, receipt.Quota, updated.CacheExpiresAt,
		affiliateWalletCreditReceiptField(receipt), affiliateWalletCreditReceiptIdentity(receipt),
		userCacheTTLSeconds(), common.MaxWalletQuota, mac, updated.AffiliateWalletCreditHydratedVersion).Int()
	if err != nil {
		return err
	}
	if result == -2 {
		return ErrAffiliateWalletConflict
	}
	if result != 1 {
		return ErrUserAuthCachePending
	}
	return nil
}

func cacheDecrUserQuota(userId int, delta int64) error {
	return cacheIncrUserQuota(userId, -delta)
}

// syncCreditUserQuotaCache 在授信事务（充值/兑换等）提交后同步把增量补进缓存
// 余额。预扣以缓存值为准（存在期间），授信不能绕过它，否则新到账的额度在
// 缓存过期前不可用；缓存未命中无需处理，下次读取会从已提交的数据库余额水合。
func syncCreditUserQuotaCache(userId int, quota int, operation string) {
	if quota <= 0 {
		return
	}
	if err := cacheIncrUserQuota(userId, int64(quota)); err != nil {
		common.SysLog(common.LogText("failed to sync %s credit to user quota cache: %s", operation, err.Error()))
	}
	rearmWalletQuotaReminderIfRecovered(userId)
}

// Helper functions to get individual fields if needed
func getUserGroupCache(userId int) (string, error) {
	cache, err := GetUserCache(userId)
	if err != nil {
		return "", err
	}
	return cache.Group, nil
}

func getUserQuotaCache(userId int) (int, error) {
	cache, err := GetUserCache(userId)
	if err != nil {
		return 0, err
	}
	return cache.Quota, nil
}

func getUserNameCache(userId int) (string, error) {
	cache, err := GetUserCache(userId)
	if err != nil {
		return "", err
	}
	return cache.Username, nil
}

func getUserSettingCache(userId int) (dto.UserSetting, error) {
	cache, err := GetUserCache(userId)
	if err != nil {
		return dto.UserSetting{}, err
	}
	return cache.GetSetting(), nil
}

// RefreshUserGroupCache publishes current user metadata after a group change.
func RefreshUserGroupCache(userId int) error {
	return PublishUserAuthCache(userId)
}

// GetUserLanguage returns the user's language preference from cache
// Uses the existing GetUserCache mechanism for efficiency
func GetUserLanguage(userId int) string {
	userCache, err := GetUserCache(userId)
	if err != nil {
		return ""
	}
	return userCache.GetSetting().Language
}
