# Roblox Cloud CLI

- 本仓库为独立 TypeScript CLI。默认不覆盖官方 `RobloxStudioBeta.exe`；Windows 上 `studio open` 会为当前版本生成同目录的 `RobloxStudioBeta_INTERNAL.exe`。
- 项目系统记录在 AGENTS.md 与 CLAUDE.md 中保持一致。
- Key、Cookie、真实账号扫描结果不得提交。真实 API 测试显式运行，默认测试离线。
- 将可复用的 Roblox API 操作沉淀为正式 CLI/SDK 能力；实现前先与用户确认目标与边界，避免依赖一次性脚本。
- 每次完成新功能后，若用户主动发起该功能的测试，待该次测试通过后，直接提交并推送本次功能相关改动到 GitHub，无需再次确认。测试失败或结果尚未确认时，先完成验证。

## 发布文案

- 内部文档、变更记录和技术说明可以详细，完整记录实现、原因与验证结果。
- Publish 时提交到 Roblox 的标题和描述（含版本备注）尽量简短、客观：标题用短语概括，描述只写必要的改动摘要；可选且无必要的描述留空。
- 不直接复制内部技术说明作为发布文案，减少无关术语、敏感或歧义措辞，降低误触文本审核的可能；保持含义准确，不用谐音、拆字等方式规避审核。简短不代表保证通过审核。

## 命令与业务模块

- 命令入口与输出：`src/cli/main.ts`、`src/cli/output.ts`。
- 游戏目录与模型：`src/universes/`；公共 SDK 入口：`src/index.ts`。
- Roblox API 与 HTTP：`src/roblox/api.ts`、`src/transport/http-client.ts`。
- 凭证与本地存储：`src/auth/`、`src/storage/`；统一错误：`src/core/errors.ts`。

## 验证与文档

- 离线测试与虚构响应样例：`tests/`、`tests/fixtures/`。
- 真实 API 冒烟测试：`scripts/live-smoke.ts`。
- 命令示例、权限、JSON 输出、退出码与备份恢复见 [命令参考](docs/cli-reference.md)。项目概览见 [README](README.md)。
- Studio Internal 补丁定位链与更新后维护见 [Internal 补丁维护](docs/studio-internal.md)。
- CI：`.github/workflows/ci.yml`。

## Windows CLI 分发

- 推送 `main` 后由 `.github/workflows/windows-release.yml` 编译并发布 `rbx-build-<编号>`；Windows 升级冒烟测试独立运行，不阻塞发布。
- `scripts/windows/install-rbx.mjs` 初始化当前用户安装和登录启动入口，每小时从 GitHub Releases 检查更新。SHA-256 核对、运行时依赖安装与启动检查均成功后切换版本。旧版目录保留给已启动的命令。
- 安装目录：`%LOCALAPPDATA%/roblox-cloud-cli-install`；业务凭证继续使用原应用数据目录。升级冒烟测试：`scripts/windows/upgrade-smoke.mjs`。
- Windows 安装包支持 `rbx update` 立即更新和 `rbx update --check` 只读版本查询，注册在 `src/cli/commands/update.ts`，复用同一个更新器。

## API Key 权限诊断

- 功能权限清单与差异检查：`src/auth/permissions.ts`；完整 Key 检查：`RobloxApi.inspectKey()`，保留资源范围且不拒绝禁用／过期状态；`identity()` 继续拒绝无效状态。
- CLI：`src/cli/commands/auth-permissions.ts`，命令 `auth check [--for <feature>]`，支持 `--universe <id-or-name>`、`--datastore <name>`。内部权限映射和 SDK `permissionFeatures`、`checkKeyPermissions` 保留。
- 清单离线；check 仅 introspect、不执行业务写操作，不把资源未知或配置通过视为真实业务访问已验证。退出码：0 配置通过，3 缺失／范围不匹配／未确认，4 Key 禁用或过期／无凭证，5 检查被拒绝。
- 离线验证：`tests/auth-permissions.test.ts`，虚构响应 `tests/fixtures/key-introspection.mjs`。新增 API 功能时同步维护权限清单。

## 个人 API Key 管理

- Windows 用 `auth cookie set` 初始化 `RBX_CLI`，已有 Cookie 可用 `auth setup`。实现见 `src/auth/managed-auth.ts`。首次接管已有 Key 且本机没有可用密钥时轮换，例行业务命令按内部映射追加缺失权限。CLI 保留 `ROBLOX_API_KEY` 和手动 Key 的路径。`--dry-run` 不修改权限。离线验证见 `tests/managed-auth.test.ts`。

- `src/auth/managed-keys.ts` 使用 Roblox 会话管理个人 API Key。CLI 为 `auth keys`（`src/cli/commands/auth-keys.ts`），SDK 导出 `ApiKeyManager`。传输层仅允许已知 Key 管理请求。
- 支持列表、详情、scope 目录、创建、编辑、复制、权限增减、重新生成和删除。Cloud Auth ID 用于删除与重新生成，写入支持预览和回读。生成的密钥用 DPAPI 存在应用数据目录下的 `managed-keys/`，用 `auth keys use` 切换当前 CLI Key。
- 离线验证见 `tests/managed-keys.test.ts`。

## DataStore

- 单条数据读取与跨游戏复制：`src/datastores/entries.ts`。
- 命令入口：`src/cli/main.ts`；SDK 导出：`src/index.ts`。
- 离线验证：`tests/datastores.test.ts`；本地备份：应用数据目录下的 `datastore-backups/`。
- Ordered DataStore 只读查榜和按键查分：`src/datastores/ordered.ts`，命令 `datastore ordered list/get`，权限 `universe.ordered-data-store.scope.entry:read`，离线验证 `tests/ordered-datastores.test.ts`。

## 本机素材缓存

- 清理模块：`src/cache/assets.ts`；SDK 导出：`src/index.ts`。
- 命令入口：`src/cli/main.ts`；离线验证：`tests/asset-cache.test.ts`。
- 缓存位置：`%LOCALAPPDATA%/Roblox/rbx-storage*` 与 `%TEMP%/Roblox/` 下的 `sounds`、`http`、`http-wob`。

## ProfileService 玩家存档

- 预设、宇宙与玩家解析、批量复制模块：`src/profiles/copy.ts`。
- 命令入口：`src/cli/main.ts`；SDK 导出：`src/index.ts`。
- 离线验证：`tests/profiles.test.ts`；备份：应用数据目录下的 `datastore-backups/`。

## 游戏图标倒计时

- 文件夹解析、图片校验与节点计划：`src/icons/frames.ts`；上传审核、换图与续跑：`src/icons/countdown.ts`。
- 命令入口：`src/cli/main.ts`；SDK 导出：`src/index.ts`。
- 离线验证：`tests/icons.test.ts`。
- 本地数据：应用数据目录下的 `icon-countdown/`（`assets.json` 素材缓存、`runs/` 进度、`anchors/` 相对时长锚点、`locks/` 运行锁）。

## 自动生成倒计时任务

- 模板与图片合成：`src/icons/render.ts`；线上图标获取、审核、任务状态与调度：`src/icons/tasks.ts`；跨进程锁：`src/icons/lock.ts`。
- CLI 接入：`src/cli/commands/icon-tasks.ts`、`src/cli/main.ts`；SDK 导出：`src/index.ts`。命令：`icon generate/countdown/status/now/restore/resume`；旧文件夹模式保持兼容。
- 默认每小时 24h..1h，再 30/15/10/5/1 分钟，加 SOON/NOW，共 31 张；每次从线上当前 Icon 获取底图，内置 SVG／固定字体转路径／35% 遮罩。
- 流程：审核全部素材后自动倒计时 → SOON；人工 NOW 停止后续倒计时；`--restore-at` 独立固定恢复，无条件切回保存的原素材。手动恢复结束任务，恢复优先于过期节点。调度进程需持续运行，中断后 `resume`。
- 本地：`icon-countdown/tasks/`、`generated/`、`generated-assets/`、`locks/`；不提交真实素材与账号结果。
- 离线：`tests/icon-tasks.test.ts`；显式真实写测试：`scripts/icon-tasks-smoke.ts`，环境变量 `RBX_LIVE_GENERATED_ICON_UNIVERSE`，命令 `npm run test:live:icons`。

## 群组素材查询

- `src/assets/list.ts` 通过 Roblox 会话只读查询群组发布的单类素材。CLI 为 `asset list --group <id> --type <type> [--archived]`（`src/cli/commands/assets.ts`），SDK 导出 `listGroupAssets` 和 `groupAssetTypes`。
- 自动翻页并拒绝循环游标，素材 ID 保留十进制字符串。默认查未归档素材。会话 Cookie 仅发送到白名单中的查询端点，群组权限由 Roblox 校验。离线验证：`tests/asset-list.test.ts`。

## 图片素材上传与素材下载

- 通用 PNG/JPEG 上传：`src/assets/upload.ts`；异步提交、查询与回执：`src/assets/operations.ts`，活动图片复用该流程。CLI：`src/cli/commands/assets.ts`，命令 `asset upload/operation`；SDK：`uploadAssetImage/getAssetOperation`。
- 默认 `Image`，可选 `Decal`，显式指定单个 User 或 Group creator，保留原文件字节。离线 `--dry-run`。上传用 `asset:read/write`，查操作用 `asset:read`。保存操作 ID 后轮询，未知结果不重试 POST；回执返回素材 ID、URI 和独立的审核状态。
- 本地回执与原图：应用数据目录的 `asset-backups/`；离线验证：`tests/asset-upload.test.ts`。

- 下载与 Decal 纹理引用解析模块：`src/assets/download.ts`。支持 PNG/JPEG、Ogg/MP3/WAV，按文件内容识别格式并保留 Roblox 交付的原始字节。
- 命令入口：`src/cli/main.ts`；SDK 导出：`src/index.ts`。
- 离线验证：`tests/asset-download.test.ts`；素材保存在用户指定路径或当前目录，默认以素材 ID 命名。

## 素材使用权限

- `src/assets/grant.ts` 实现向单个体验批量授予素材 `Use` 权限。CLI 为 `asset grant <asset-ids...> --universe <id> [--dry-run]`（`src/cli/commands/assets.ts`），SDK 导出 `grantAssetUse`。
- Open Cloud Key 需 `asset-permissions:write`，由 Roblox 校验实际访问权。体验授权是永久的。逐素材核对 API 回执，部分失败或未确认退出码 3。写请求不自动重发。
- 离线验证见 `tests/asset-grant.test.ts`。

## 玩家清档

- 批量清档模块：`src/profiles/clear.ts`；底层存档读写：`src/datastores/entries.ts`。
- 命令入口：`src/cli/main.ts`；SDK 导出：`src/index.ts`。
- 离线验证：`tests/profile-clear.test.ts`、`tests/storage-cli.test.ts`；备份：应用数据目录下的 `datastore-backups/`。

## 玩家存档历史

- 历史版本与 ProfileService 摘要模块：`src/datastores/entries.ts`、`src/profiles/history.ts`。
- 命令入口：`src/cli/main.ts`；SDK 导出：`src/index.ts`。
- 离线验证：`tests/datastores.test.ts`、`tests/profile-history.test.ts`。

## 玩家封禁

- 封禁与解封模块：`src/moderation/restrictions.ts`。
- 命令入口：`src/cli/main.ts`；SDK 导出：`src/index.ts`。
- 离线验证：`tests/restrictions.test.ts`。

## 玩家清单

- 玩家清单与查找模块：`src/players/catalog.ts`；玩家解析接入：`src/profiles/copy.ts`。
- 本地存储：`src/storage/store.ts`；数据：应用数据目录下的 `players.json`。
- 命令入口：`src/cli/main.ts`；SDK 导出：`src/index.ts`。
- 离线验证：`tests/players.test.ts`。

## 公开游戏搜索、收藏与启动

- 公开搜索和 Place 查询：`src/games/discovery.ts`；收藏和昵称：`src/games/catalog.ts`，存于应用数据目录的 `games.json`，由 `LocalStore` 加锁并原子写入。
- CLI：`src/cli/commands/games.ts`，命令 `game search/add/list/find/nickname/remove` 和 `play`；SDK：`src/index.ts`。支持中文和标题片段。在线候选先由用户选择；非交互和 JSON 模式返回候选、退出码 3，重用选中 Place ID。
- 公开查询无需 Key 或 Cookie。Windows 启动：`src/games/launch.ts`，通过 `roblox://placeId=` 交给官方 Player，只回报已请求启动。收藏与托管游戏扫描独立。离线验证：`tests/games.test.ts`。

## 群组角色管理

- 角色查询、成员查询与批量添加/移除模块：`src/groups/roles.ts`。
- 命令入口：`src/cli/main.ts`；SDK 导出：`src/index.ts`。
- 离线验证：`tests/groups.test.ts`。

## 游戏标题与简介本地化

- 固定 18 种语言：`src/localization/languages.ts`，标题和简介的 `read/write` 使用这份清单；`localization read --all` 保留实时语言目录。
- 标题简介读写与支持语言管理：`src/localization/game-info.ts`。
- 源语言标题／简介由 `localization write` 自动定位 Universe 的 `rootPlace`，通过 Cloud Update Place 修改；不要直接 PATCH Universe 的 `displayName`。其他语言继续走本地化接口。
- 命令入口：`src/cli/main.ts`；SDK 导出：`src/index.ts`。
- 离线验证：`tests/localization.test.ts`；真实只读验证：`scripts/localization-smoke.ts`。
- 本地备份：应用数据目录下的 `localization-backups/`。

## 倒计时诊断日志

- CLI 诊断模块：`src/cli/countdown-log.ts`；接入：`src/cli/main.ts`。
- 本地诊断：应用数据目录下的 `icon-countdown/logs/*.diagnostic.ndjson`。
- 离线验证：`tests/countdown-log.test.ts`。

## Configs 与 A/B 实验

- 配置草稿、发布与历史恢复：`src/configs/repository.ts`；实验及异步操作：`src/experiments/experiments.ts`。
- 公共请求回执与备份：`src/cloud/common.ts`；命令上下文：`src/cli/context.ts`；命令注册：`src/cli/commands/`。
- CLI：`configs`、`experiments`；SDK 导出：`src/index.ts`。仅管理 InExperienceConfig 和游戏内配置实验。
- 离线验证：`tests/configs.test.ts`、`tests/experiments.test.ts`、`tests/cloud-cli.test.ts`；显式真实只读验证：`scripts/cloud-management-smoke.ts`。
- 本地备份：应用数据目录下的 `config-backups/`、`experiment-backups/`。发布必须提供审阅的草稿哈希；异步未完成保留操作 ID，不重试写入。

## Place 服务器人数上限

- 模块：`src/universes/places.ts`；CLI：`src/cli/commands/places.ts`，命令 `places list/update --universe <id-or-name>`；SDK 导出：`src/index.ts`。
- `update` 必须且只能选择 `--place <id>` 或 `--all`，`--max-players` 为正整数；仅更新 Cloud Place 的 `serverSize`，权限 `universe.place:write`。写前读原值、写后回读；批量逐项报告，失败退出码 3，不自动重试写入，不关闭 Studio 或重启服务器。
- 离线：`tests/places.test.ts`；显式真实写验证：`scripts/places-smoke.ts`，环境变量 `RBX_LIVE_PLACES_UNIVERSE`，命令 `npm run test:live:places`。原值备份在应用数据目录 `place-backups/`，测试后恢复。
- `places create` 使用会话 Cookie 创建子 Place，默认 Baseplate（95206881），可指定模板。用 API Key 配置名称及可选人数上限并回读。结果不明时查询目录并返回候选 ID，已创建但配置未确认时保留新 ID。
- `places remove` 用 API Key 验证目标子 Place 的归属和 Root 标记，用会话 Cookie 移除，再回读目录确认。SDK 导出 `createPlace` 和 `removePlace`。创建和移除不自动重试写入。

## Place Social Slots

- 配置读写与回读核对：`src/universes/social-slots.ts`；CLI：`src/cli/commands/places.ts`；SDK 导出：`src/index.ts`。
- `places social-slots read/write --universe <id-or-name> --place <id>` 只针对一个 Place，核对 Develop API 返回的 Place 和 Universe ID。写入支持 `disabled`（API `Empty`）、`automatic`、`custom`（需 `--count`），只 PATCH Social Slots 字段，不重启服务器。
- `auth cookie set/clear` 管理手动录入的会话，存于应用数据目录的 `cookie.dpapi`。Cookie 仅发送到白名单端点。只对确认拒绝的 CSRF 挑战应答一次。Key 权限诊断不验证会话。
- 离线验证：`tests/social-slots.test.ts`。

## 服务器重启

- 重启模块：`src/universes/restart.ts`；命令入口：`src/cli/main.ts`；SDK 导出：`src/index.ts`。
- `servers restart --universe <ID>` 默认立即重启所有活跃 Place 的旧服。`--all` 纳入当前版本，`--countdown` 由 Roblox 延迟一分钟。
- `--place <ID>` 仅重启指定 Place，可与 `--all/--countdown` 组合；`--all` 不扩大 Place 范围。SDK `ServerRestartOptions.placeIds` 支持多个 ID，去重后发送数字数组，空数组与非法 ID 在请求前拒绝；省略才覆盖所有活跃 Place。不自动重试写请求，归属由 Roblox 校验，失败不回退为全宇宙重启。权限仍为 `universe:write`。
- `servers status --universe <ID>` 通过只读重启影响预估接口汇总活跃服务器和预计受影响的旧服。
- 离线验证：`tests/server-restart.test.ts`。

## 游戏内本地化表

- 原生表的差量、缺译与补译：`src/localization/table.ts`。编辑态 Studio 读写脚本：`src/localization/studio-table.ts`。
- CLI：`localization table read/write/translate`、`deepseek auth/models/config`（`src/cli/commands/localization-table.ts`）。通过 `src/studio/mcp.ts` 直连 Windows 官方 MCP，统一读写 `LocalizationService.GameTranslations`。SDK 导出：`src/index.ts`。
- DeepSeek Key 存 `deepseek.dpapi`，模型配置 `deepseek.json`，译文缓存 `localization-cache/translations.jsonl`。编辑态读写和命中缓存的补译无需联网。
- 离线验证：`tests/localization-table.test.ts`。

## 打开 Studio 项目

- 启动与会话识别：`src/studio/launch.ts`；Internal 补丁：`src/studio/internal.ts`。命令 `studio open [game] [--place <id>] [--no-wait] [--timeout <s>]`、`studio patch`、`studio list`（`src/cli/main.ts`）；SDK 导出：`src/index.ts`。仅 Windows，不需要 API Key；CLI 与 SDK 只启动 Internal Studio，不提供官方原版启动选项。
- 目标解析优先用游戏目录的 `rootPlaceId`（扫描/刷新时从 Cloud v2 Universe 的 `rootPlace` 记录），缺失时走公开 `develop.roblox.com` / `apis.roblox.com/universes/v1/places/{id}/universe`。
- 已打开同 Place 的 Internal 编辑会话只切前台；即使窗口标题不带 `[Internal]`，也按进程命令行中的 `RobloxStudioBeta_INTERNAL.exe` 识别。同 Place 若已由官方 Studio 打开则拒绝启动，要求先关闭。标题从占位的 `Place1 - Roblox Studio` 变为实际项目标题后视为加载完成。补丁同时修改权限 helper 和使用相同标志位的零售版保护 guard；任一定位失败均硬失败，不回落到官方 exe。参数未公开文档化。
- `studio close [games...] [--place] [--pid] [--all] [--force] [--timeout]`：默认软关闭（CloseMainWindow，Studio 自行弹保存提示，超时未关返回 `pending`），`--force` 结束编辑器及 `-editpid` 指向它的 Team Test 进程；`--all` 不可与 `--force` 同用。
- 离线验证：`tests/studio.test.ts`、`tests/studio-internal.test.ts`。维护手册：[Internal 补丁维护](docs/studio-internal.md)。

## Studio 游戏视口截图

- CLI `studio screenshot --place <id> --out <path>`，注册 `src/cli/commands/studio-screenshot.ts`；SDK `screenshotStudio`，入口 `src/studio/screenshot.ts`。
- 默认 iPhone 17 Pro 横屏（`i17p`）。官方 MCP 与设备回读由 `src/studio/device-simulator.ts` 处理；Windows 可选依赖 `@microsoft/winappcli` 按 UIA 的 `QEngineWidget` 边界保存 PNG。支持遮挡的编辑窗，最小化时报错。无需 Roblox 凭证。
- 切换后验证设备和方向，截图后退出模拟并回读确认 Current device。`--device current` 保留当前视口。JSON 区分模拟分辨率与文件像素尺寸。离线验证：`tests/studio-screenshot.test.ts`。

## Studio 保存与发布

- `studio save` 和 `studio publish` 由 CLI 直接执行，都要求 `--source-place`，复用 `src/studio/mcp.ts` 的 Windows 官方 Studio MCP。命令注册：`src/cli/commands/studio-release.ts`。
- 保存：`src/studio/save.ts`，使用一次 `save_place` 的确切云端版本回执，最多等 30 秒。可选 `--title` 只写新版本，凭写入回执确认，省去历史回读；`NotNeeded` 时不改旧版本。权限 `studio-save-title`。独立的版本历史和带详情的备注命令仍在 `src/universes/place-versions.ts`。
- 发布：`src/studio/publish.ts`，显式 `--universe` 与 `--place <ids...>`，串行发布 Edit 会话当前内容。目标可以是源 Place，且必须属于源 Universe。选中 Root 时最后发布。按目标日志及并行云端版本回读确认，Studio 结束并恢复源会话后才能继续。单目标默认 300 秒，逐项返回状态和版本。无自动重发。权限 `studio-publish`；真实保存或发布需用户明确要求。
- 离线验证：`tests/place-versions.test.ts`、`tests/studio-release.test.ts`。

## 体验徽章

- `src/badges/badges.ts` 实现列表、详情、免费额度、创建和状态修改。CLI 为 `badge list/get/quota/create/enable/disable`（`src/cli/commands/badges.ts`），SDK 从 `src/index.ts` 导出。
- 列表使用 Roblox 会话并完整翻页，Roblox 仅对有体验管理权限的会话返回停用徽章。已知 ID 可免凭证查询详情。
- `badge enable/disable <badge-id>` 与 SDK `setBadgeEnabled` 只修改 `enabled`，使用 `legacy-universe.badge:write`。支持只读预览、原值备份、状态回读，目标状态已满足时跳过 PATCH。
- 创建固定 `expectedCost=0`，使用通用权限 `legacy-universe.badge:manage-and-spend-robux`，Roblox 校验实际体验访问权。支持离线 `--dry-run`。写后回读，徽章与图标 ID 保留十进制字符串。CLI 回执位于 `badge-backups/`。未确认退出码 3，不自动重发。离线验证见 `tests/badges.test.ts`。

## 游戏活动

- 活动模型、校验、分页与写入回读：`src/events/events.ts`；图片上传与异步操作查询：`src/events/images.ts`；结果持久化：`src/events/receipts.ts`。
- CLI：`src/cli/commands/events.ts`，命令 `events categories/list/get/create/update/delete/upload-image/image-operation`；SDK：`GameEvents`、`uploadEventImage`、`getEventImageOperation`，由 `src/index.ts` 导出。仅管理游戏活动，不包含旧版更新通知；API 为 Experimental。
- 活动 ID 超过 2^53，必须用十进制字符串，不使用普通 `id()` 或 Number；其他 ID 继续要求安全整数。时间必须带时区；PATCH 只发送显式字段，单端时间修改与原时间合并校验。创建、修改后核对回读字段及 `allThumbnailsCreated`，删除以 204 确认；不自动重试写入，结果不明返回 `unverified`、退出码 3。
- 图片分步上传，显式指定 User/Group creator；PNG/JPEG 转 PNG，通过 Assets API 上传，返回 mediaId 供 `--thumbnail` 绑定。保留未完成操作 ID，`image-operation` 只读查询；上传完成及引用核对不代表审核通过或正常显示。活动权限 `universe.event:read/write`；图片 `asset:read/write`。
- CLI 写前备份与写后回执：应用数据目录 `event-backups/`（原配置/请求、`.result.json`；图片另存 `.png`、已接受操作 `.operation.json`）。删除备份不能恢复原活动 ID 或 RSVP；SDK 活动备份目录可选，图片上传必须提供备份目录。
- 默认列表为进行中及未来活动，`--all` 包含结束活动；完整翻页并拒绝循环游标。离线验证：`tests/events.test.ts`，仅虚构数据，不运行真实写入。
- 文本规则唯一源头：`src/events/rules.ts`；`events rules` 离线显示规则与来源，SDK 导出 `eventRules/eventTextSummary/validateEventText`。按官方 Dashboard 前端快照（2026-11-13）校验 title/subtitle/description 的 25/25/1000 UTF-16 单位上限，emoji、变体符、连接符计入；不自动截断或改写。CLI 参数／文件与 SDK 同步校验，超限早于请求；CLI 创建修改回执 `validation` 显示已提供字段的长度与剩余量，声明本地校验不包含服务端审核。400 文本异常提示规则，不断言必为超长；HTTP 诊断脱敏且限制输出长度。

## 体验订阅商品

- 商品管理：`src/subscriptions/products.ts`。CLI：`src/cli/commands/subscriptions.ts`，命令 `subscription list/get/create/update/activate`，每次显式指定游戏。SDK：`SubscriptionProducts`，由 `src/index.ts` 导出。
- 使用 Creator Dashboard 会话接口，Cookie 由 `rbx auth cookie set` 提供。封面上传用同一会话获取操作者 ID。Cookie 仅发送到传输层白名单内的方法和路径。商品 ID 保留十进制字符串并输出 `EXP-…`。
- 创建支持 Robux 月订阅，最低 49 Robux，开启区域计价；先创建未上架商品再传封面。保留已创建 ID，传图失败可用 `update --image` 补传。上架直接请求商品激活并回读销售状态。
- 写入支持 `--dry-run`、写前备份和回读，已受理或结果不明时不重发写请求。CLI 本地备份 `subscription-backups/`；离线验证 `tests/subscriptions.test.ts`，真实商品与账号结果不提交。

## 开发者产品同步

- 单产品默认图标上传：`src/devproducts/icon.ts`，命令 `devproduct icon <游戏> <productId> --image <path> [--dry-run]`，SDK `uploadDeveloperProductIcon`。PNG/JPEG 等比缩小至 512×512 内，保留透明度；PATCH 只发 `imageFile`，写前备份配置与上传 PNG，写后回读图标 ID，最多 5 次，只读重试。仅 ID 变化且 `iconStatus=configured` 时为 `verified`，只表示引用变更并排除已知占位图，不代表审核通过或显示正常；占位图继续回读，最终仍为占位图时报 `ICON_PLACEHOLDER`，未确认退出码 3。权限 `developer-product:read/write`；离线 `tests/devproduct-icon.test.ts`。

- 图标 ID 分类：`src/devproducts/products.ts`，SDK `classifyDeveloperProductIcon` 与类型 `DeveloperProductIconStatus`。`DeveloperProduct.iconStatus` / `devproduct list` 区分 `missing`（空或 0）、`placeholder`（已知占位图 ID 集合，目前 `88963008124478`）、`configured`（其他非空 ID，显示未验证）；保留非零原 ID，不额外请求缩略图、不新增权限，查询退出码不受图标状态影响。不得仅凭非空 ID 断言正常图标；清单不是官方完整默认 ID 表。离线 `tests/devproducts.test.ts`。

- 接口、表解析、分页：`src/devproducts/products.ts`；diff 计划、确认码、执行与备份：`src/devproducts/sync.ts`；通用行解析 `parseRecordRows`：`src/localization/lua-table.ts`。
- CLI：`src/cli/commands/devproducts.ts`，命令 `devproduct list <游戏>`、`devproduct sync <游戏...> --source <rbxm> [--confirm <token>]`；SDK 导出：`src/index.ts`。
- 来源为 Studio `项目文档/开发者产品` 的 `{ en, zh, price }` 行，单向推送；按 en 匹配改价，匹配不上先复用表外商品（ProductId 升序）再新建；重名或列表拉不全则拒绝该宇宙。
- 出现 reuse 时整批不写，返回 `confirmation_required` + `confirmToken` + `agentInstruction`，退出码 6；确认码绑定表与云端快照，变化即失效。写后回读最终一致，不符时按 READBACK_DELAYS_MS 重读（只重读不重写）。权限 `developer-product:read/write`。
- 离线：`tests/devproducts.test.ts`；真实写：`scripts/devproducts-smoke.ts`，环境变量 `RBX_LIVE_DEVPRODUCTS_UNIVERSE`，命令 `npm run test:live:devproducts`。备份：应用数据目录 `devproduct-backups/`。
