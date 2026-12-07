# 星桥 StarBridge · New API 国内模型网关（成品说明 v0.18.1 · 上游基线 upstream/main@6e40d9a63）

## 名称与来源

- **星桥 / StarBridge** 是本成品（发行版）的名称，只作用于发行物命名：镜像别名 `starbridge-gateway:<version>`。
- 代码主体的上游身份保持不变：模块路径 `github.com/QuantumNous/new-api`、`LICENSE`（AGPL-3.0）、`NOTICE` 与 `THIRD-PARTY-LICENSES.md` 均随镜像分发。
- 官方上游镜像仍写作 `calciumion/new-api`，PoC 可直接用它替换 `NEW_API_IMAGE`（此时不含本项目的私有补丁）。
- 旁路能力（Kiro / Antigravity / Codex / Grok 账号接入）由 AIClient2API、CLIProxyAPI、Sub2API **各自独立部署**后经渠道类型 58/59/60 接入；本项目不包含它们的源码，因此不改动本项目的许可证。

## 定位

以 **QuantumNous/new-api 最新上游**为主项目，做一套面向国内模型的聚合网关：

- 国内官方 API / Coding Plan 统一接入
- ChatGPT Codex 订阅原生接入
- Kiro / Antigravity / Claude / Copilot 等账号类上游通过旁路服务接入
- 生图 / 视频通过 new-api 的图片接口与 Task Plugin 接入
- 私有补丁保持很小，能持续跟随上游 release

本仓库不是旧 fork 的继续开发，而是 **从上游 release 重新承载私有补丁** 的成品基线。

## 目录

| 路径 | 说明 |
|---|---|
| `PRODUCT.md` | 本文档 |
| `PRODUCT_VERSION` | 成品版本 |
| `docs/ITERATION_PLAN.md` | 迭代规划与验收标准 |
| `docs/UPSTREAM_SYNC.md` | 上游跟进、patch 重放、回滚 |
| `docs/PROVIDER_MATRIX.md` | 国内模型 / 生图 / 旁路矩阵 |
| `docs/OPERATIONS.md` | 上线后的自服务操作面板：接模型、接源、发令牌、排错 |
| `docs/DEPLOY.md` | 部署到服务器的最短可跑路径（含"服务器上没有 Go/Bun"的镜像搬运法，2026-10-26 全新克隆实测） |
| `docs/VERIFICATION.md` | 已完成的验证证据 |
| `docker-compose.poc.yml` | new-api + AIClient2API + Postgres + Redis |
| `.env.product.example` | compose 环境变量模板 |
| `Dockerfile.product` | 成品镜像（复制 Linux 二进制） |
| `Makefile.product` | 可选 make 入口（本机未安装 make 时用 product.sh） |
| `scripts/product.sh` | 统一入口：image / up / down / ps / logs / status / check / check-full / drill |
| `scripts/build-image.sh` | 构建含私有补丁的成品镜像 |
| `scripts/upstream-sync.sh` | 上游状态 / 导出 / 重放 / 校验 / 一键演练 `drill` |
| `scripts/mock-upstream.cjs` | 假上游（固定 usage），供端到端脚本使用 |
| `scripts/verify-daily-limit.mjs` | 日限额 14 项边界检查（缓存路径 / DB 路径 / 无 Redis 均可跑） |
| `scripts/verify-compat.mjs` | 协议与接线兼容检查（chat / messages / gemini / images / 错误语义） |
| `scripts/verify-channel-types.mjs` | 逐上游类型的面板适配与限额生效检查 |
| `scripts/verify-minimal-deployment.mjs` | 最小部署形态实测（无 Redis、无内存缓存）：`/setup` 首启 + 两个日限额，SQLite/MySQL 已各 10/10 |
| `scripts/backup-drill.sh` | 备份恢复演练（Postgres）：转储 → 旁路库恢复 → 逐表行数比对 → 用恢复库起容器探活；只读生产库，删库名有 `nap_restore_*` 守卫 |
| `scripts/linux-gate.sh` | 跨平台门禁：在 `node:24` 与 `golang:1.26` 容器里重跑 shell/harness 语法、`upstream-sync status` 与后端构建+定向回归（本机是 Windows，CI 是 Linux） |
| `patches/series/` | **主机制**：由分支提交生成的 patch series（`git am -3` 重放） |
| `patches/legacy/` | pre-commit 基线的手工 file patch，仅供 `USE_SERIES=0` 回退与历史对照 |

已构建镜像（按上游 `upstream/main@6e40d9a63` 源码）：`new-api-daily-limit:{0.18.1,local}`，别名 `starbridge-gateway:{0.18.1,local}`（含 `LICENSE`、`NOTICE`、`THIRD-PARTY-LICENSES.md`；镜像 `sha256:0795ed6a5c10…`，amd64/linux，316,166,210 bytes）。版本 tag 不可变：内容变化必须升 `PRODUCT_VERSION`。

0.18.0 构建已在独立本地栈完成首启和全套端到端；0.18.1 与它运行时代码相同，只修复 CI/Linux 门禁里误引未跟踪 `imgkit/` 的问题并重打版本 tag。0.18.1 镜像启动后 `/api/status` 自报 `version=0.18.1`、`setup=false`。0.18.0 构建的端到端结果为日预算 **38/38**、协议兼容 **8/8**（未配置模型 404 已实测）、可观测性 **17/17**、渠道类型适配 **17/17**（mock 可路由类型限额 **13/13**）、无 Redis 的 SQLite 最小部署 **10/10**。

0.18.1 已通过普通快照发布到 `starbridge/main`（`48177fed2`），tag 为 `starbridge-0.18.1`，GitHub Release 与 Product Gates run 47854085362（frontend/backend success）已完成。0.18.0 的 tag 因发布门禁误引本机未跟踪 `imgkit/` 而未发布、未部署，tag 保持不可变，由 0.18.1 取代。

香港生产已升级网关 0.18.1 和侧车 AIClient2API 3.8.1；PG/Redis 未重建。生产冒烟 **12/12**，临时渠道、令牌与价格经独立数据库查询确认清理，`ModelPrice={}`；回滚备份、0.17.0 镜像、`.env.pre-0.18.0` 与侧车旧镜像保留。

## 每日预算的三层（0.7.0 起）

| 层级 | 设在哪 | 拦什么 | 错误码 |
|---|---|---|---|
| 渠道（上游） | 渠道抽屉「其它设置」，或 `import-channels.mjs` 的 `setting` | 单个上游今天还能不能继续接活 | `channel:daily_token_limit_exceeded` / `channel:daily_request_limit_exceeded` |
| 用户 | 用户列表 → 行菜单「每日预算」 | 某个人今天还能不能继续用 | `user:*` 两个 |
| 分组 | 用户页顶部「分组每日预算」 | 某个团队/套餐今天的总量 | `group:*` 两个 |
| 多 key 渠道里的单把 key | 渠道 `setting.key_daily_token_limits` / `key_daily_request_limits`（JSON，按 key 索引） | 一把 key 打满就跳过它，整池打满才 429；失效的 key 自动摘除、冷却后自动恢复 | `channel:key_daily_limit_exceeded` |

三者独立生效，先到先拦（用户 → 分组 → 渠道，token 先于请求数），0 = 不限，按本地零点清零。
面板里的"今日已用"就是拦截读的那组计数器；只读接口 `/api/user/:id/daily_budget`、
`/api/group/daily_budget` 返回同一份数字。

## 快速启动

### 模式 A：成品镜像（含日限额补丁）

前置：Docker、Go 1.26+、Bun **1.4+**（上游从 `v1.0.0-rc.47` 起把前端类型入口改成 `bun check -b`，1.3.x 没有这个子命令）。

```bash
cp .env.product.example .env
# 修改 .env 中的密码和 SESSION_SECRET
./scripts/product.sh image
./scripts/product.sh up
```

`up` 现在会**等容器进入 healthy 才返回**（实测输出 `==> new-api healthy`）。原因是 0.6.0 上真实踩过：`up -d` 创建立即返回，此时跑 harness 会得到 7/15 的 401 `Invalid token` 假红，看起来和真回归一模一样。

等价的原始命令：

```bash
./scripts/build-image.sh
docker compose --env-file .env -f docker-compose.poc.yml up -d
```

如果本机有 make，也可以：

```bash
make -f Makefile.product image up
```

访问：

- New API：`http://localhost:3800`
- AIClient2API：`http://localhost:3100`

### 模式 B：快速 PoC（官方镜像，不含私有补丁）

```bash
cp .env.product.example .env
# 把 NEW_API_IMAGE 改为 calciumion/new-api:latest
docker compose -f docker-compose.poc.yml up -d
```

官方镜像用于验证旁路与渠道协议；成品功能（日限额）需要模式 A。

## 首次配置

> 面板里怎么操作、有哪些页面、接一个新源的完整步骤见 `docs/OPERATIONS.md`。

1. 打开 New API，完成管理员初始化。
2. 添加上游渠道：

   | 上游 | 渠道类型 | Base URL / Key |
   |---|---|---|
   | DeepSeek | 43 | `https://api.deepseek.com` + 官方 Key |
   | 智谱 GLM Coding Plan | 26 | `glm-coding-plan` 或官方端点 + Coding Plan Key |
   | Kimi Coding Plan | 25 | `kimi-coding-plan` 或官方端点 + Key |
   | 豆包 Coding Plan | 45 | `doubao-coding-plan` + Ark Key |
   | AIClient2API（Kiro/Antigravity/Codex/Grok） | 59 | `http://aiclient2api:3000` + 旁路 API Key |
   | CLIProxyAPI（备选） | 58 | `http://<host>:8317` + 旁路 API Key |
   | 阿里百炼生图 | 17 + Alibaba 插件 | `https://dashscope.aliyuncs.com` + DashScope Key |
   | 豆包 Seedream | 45/54 + Doubao 插件 | `https://ark.cn-beijing.volces.com` + Ark Key |
   | OpenAI/GPT-Image | 1 | 官方或兼容 Base URL + Key |

3. AIClient2API 首次启动后，在 `http://localhost:3100` 添加 Kiro/Antigravity 账号。
4. 给订阅类渠道设置“每日 Token 限额”和“每日请求数限额”：前者挡文本刷量，后者挡生图/视频等不回报用量的按次消耗，避免单账号被跑穿。

## 设计原则

1. **核心不合并旁路代码**：账号池/OAuth 刷新放在 AIClient2API / CLIProxyAPI / Sub2API，通过 58/59/60 渠道接入。
2. **私有补丁保持小**：在当前基线上按同一条命令重测 —— 两个日预算特性的实现改动 **30 个文件 `+889/-38`**，含测试与前端 locale 共 **43 个文件 `+1430/-39`**（`git diff --shortstat "$(./scripts/upstream-sync.sh base)"..HEAD -- common constant dto i18n model relaykit service controller router web/src`，实现面那条再加排除 `':!*_test.go' ':!*__tests__*' ':!web/src/i18n'`）。这里修正过一次口径：旧命令的目录清单漏了 `controller` 与 `router`，等于把只读接口的实现排除在"补丁有多小"之外，所以 0.5.0 时代写的 25 个文件 `+587/-38` 是**低报**。改的是过滤器 + 结算/提交钩子，不重写选路核心。
3. **跟上游优先**：一条 `./scripts/upstream-sync.sh drill <上游 ref>` 完成"overlap 预估 → 重放 `patches/series` → 构建 + 回归 + 类型门"，非 0 退出即说明这一版要人工处理，输出里直接给冲突文件与后续命令。节奏按上游 release 而不是按月：实测 rc.44/45/46/47 间隔 4~5 天（`docs/VERIFICATION.md` §20）。
4. **国内模型优先**：DeepSeek、Kimi、智谱、通义、MiniMax、火山、百度、腾讯等使用 new-api 原生渠道。
5. **生图走官方扩展点**：优先用 new-api 内置 Task Plugin（阿里 Wan/Qwen-Image、豆包 Seedream），不修改核心。

## 许可证与分发

本项目基于 new-api（AGPL-3.0）。对外分发镜像/二进制时，需按 AGPL-3.0 提供对应源码；成品镜像保留 `LICENSE`、`NOTICE`、`THIRD-PARTY-LICENSES.md`。AIClient2API、Sub2API、CLIProxyAPI 各自遵循其独立许可证，使用前请分别确认。

镜像默认使用 `latest` 便于快速验证；生产部署建议在 `.env` 中 pin digest（`.env.product.example` 已给出 AIClient2API 的快照 digest 注释）。

生产前至少完成：修改所有默认密码、启用 TLS/反向代理、配置 Postgres 备份、启用 Redis（多实例日限额）、设置 `SESSION_COOKIE_SECURE`、评估非 root 运行。compose 已默认把 AIClient2API 的 OAuth 管理面绑定到 `127.0.0.1`；远程使用请走 SSH 隧道或带认证的反向代理。

## 迭代规划

详见 [docs/ITERATION_PLAN.md](docs/ITERATION_PLAN.md)。当前 v0.18.1（上游基线 `upstream/main@6e40d9a63`）已完成：

- 上游基线重建
- 日限额后端 + 前端 + 测试（Token 预算与请求数预算两个维度，含生图/按次计费任务）
- 面板内显示当日预算消耗（渠道抽屉「其他设置」页签：已用/限额/今日被跳过的选路次数）
- 多 key 渠道的每把 key 独立预算与用量，面板内可编辑（`PUT /api/channel/:id/key_daily_limits`，越界索引与负数被拒）
- 失效 key 自动摘出池子，冷却结束自动恢复（选项 `MultiKeyAutoRecoverMinutes`），同一 key 每天自动恢复次数可设上限
- 每把 key 的每分钟请求上限（RPM）、上游 429 自动冷却（读取上游 `Retry-After`，缺省 `KeyRateLimitCooldownSeconds`）、同客户端粘在同一把 key（`KeyAffinityTTLSeconds`）
- 面板里可单独测试某一把 key（不计费、不改状态），每把 key 的用量带进度条
- 旁路容器可把账号状态（额度用尽/封禁/凭据失效，含恢复时间）推给网关，选路自动跳过；面板显示每把 key 今日失败数；容量类 429 不冷却 key
- 我们自己的限流/阻塞响应带 `Retry-After`（取最早可用时间），上游 429 的 `Retry-After` 也透传给客户端；每把 key 的选路只解析一次渠道设置
- 用户级与分组级每日预算（Token / 请求数两条），面板内可设
- 三条旁路容器验证
- 内置阿里图片插件 mock 验证
- compose 起停与容器网络验证
- patch 跨 rc.46 / rc.47 / main 重放验证；跟进收敛为一条 `drill` 命令。2026-11-25 跟进最新 main，
  以 `upstream/main@6627f0e3` 为新基线完成最终 105/105 补丁重放（29 个上游提交、136 个上游文件变化），
  保留上游缓存、插件市场与请求插件行为，并完成全量后端、前端和三库回归
- 2026-12-07 跟进 `upstream/main@6e40d9a63`（28 个上游提交、193 个文件），106 个补丁全部重放；
  吸收插件路由开关、Responses→Claude、模型广场排序、Claude/Gemini 流式与计费修复、订阅结算封顶、
  Redis 499 与页脚 HTML 消毒。冲突只在选路和 i18n 两个文件，另补自动分组日预算回归
- 新上游拆出的 `pluginkit` 与既有 `relaykit` / `tokenkit` 一并纳入独立构建和 Linux/CI 门禁
- Antigravity 侧车模板升到 AIClient2API 3.8.1 并持久化 `/app/.private`；新增 RT 批量导入脚本，
  自动合并 `MODEL_PROVIDER`，避免“池已加载但请求不路由”
- 本地请求错误不再进入按 key 冷却/失败计数；百炼图片 usage 与实际交付数量不一致时保留预扣；
  任务私有数据完整持久化按 key 索引与凭据账号
- 备份恢复演练（Postgres：转储 → 旁路库恢复 → 逐表行数比对 → 用恢复库起服务探活）
- 跨平台门禁（Linux 容器内重跑工具层与后端回归）

## 上游更新

详见 [docs/UPSTREAM_SYNC.md](docs/UPSTREAM_SYNC.md)。核心命令：

```bash
./scripts/upstream-sync.sh status                      # 落后多少 + overlap 预估（哪些文件双方都改了）
./scripts/upstream-sync.sh drill upstream/main         # 一键演练：导出 series → 重放 → 构建/回归/类型门
./scripts/upstream-sync.sh export-series          # 分支提交 → patches/series + fail-closed 校验（基线由脚本自取）
./scripts/upstream-sync.sh apply v1.0.0-rc.47           # 新 tag 上 git am -3 重放 series
./scripts/upstream-sync.sh check ../new-api-v1.0.0-rc.47
# 发布前完整校验（worktree 内构建前端 + typecheck + 后端回归）
./scripts/upstream-sync.sh check-full ../new-api-v1.0.0-rc.47
```

## 验证

详见 [docs/VERIFICATION.md](docs/VERIFICATION.md)。所有证据均来自实际构建、测试、容器或浏览器操作。

可复现的验证结论（命令见 `docs/UPSTREAM_SYNC.md` §6）：

- 新鲜 worktree 从当前基线（`upstream-sync.sh base`）重放补丁 → 前端构建 + 类型检查 + 后端回归全通过；在 `v1.0.0-rc.47` 上的实测见 `docs/VERIFICATION.md` §21。
- 日限额端到端 38/38：渠道/用户/分组、每 key 预算/RPM/冷却/亲和、外部账号状态、图片请求与自动恢复均覆盖。
- 协议/接线兼容 8 项全通过：OpenAI、Claude、Gemini 三种入站格式 + 生图 + 错误语义（未配置模型 404、已配置无候选 503、日限额 429 三者区分）+ 无效令牌 + 旁路可达。
- 逐上游类型：17/17 类型面板适配、13/13 个 mock 可路由类型到顶 429（含 58/59/60 旁路类型与 62/63 推理框架）；4 个已知 mock 协议缺口不冒充限额已测。
- 前端全量 240 个文件 / 2,942 项通过，类型检查 1,511 个文件无错误。
- 三库与首启：真实 SQLite/MySQL/PostgreSQL 回归矩阵通过；0.18.0 另在无 Redis 的全新 SQLite 容器完成首启与预算验证 10/10，Postgres 镜像栈完成 38/38 日预算验证；`/setup` 向导建出的首个账号即管理员，无需手工提权。
- 发布门禁已落成 `.github/workflows/product-gates.yml`，并纳入 `relaykit` / `tokenkit` / `pluginkit` 独立构建；0.18.1 快照的真实 CI run 47854085362 全绿。
- 香港生产已升级网关 0.18.1 与 AIClient2API 3.8.1，生产冒烟 12/12，临时数据清理后 `channels=0`、`live_tokens=0`、`ModelPrice={}`。
- 文档自身也过了"主张 vs 证据"审计（`docs/VERIFICATION.md` §12）：过期数字、凭记忆写的面板地图、含糊的时序说法都改成了实测值。

上线后的自服务操作面板见 [docs/OPERATIONS.md](docs/OPERATIONS.md)。真实 Kiro/Antigravity 账号与真实国内厂商 Key 仍未接入，属于外部凭据依赖。
