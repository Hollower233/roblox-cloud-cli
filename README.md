# ☁️ Roblox Cloud CLI

用 `rbx` 在终端管理 Roblox 游戏。把发版、存档维护和本地化等重复操作写成命令，方便在多个游戏之间复用。

## 🛠️ 能做什么

- 🎮 **管理游戏和服务器** · 扫描并缓存游戏目录，查看服务器状态、按宇宙或指定 Place 重启旧服、调整 Place 人数上限。
- **搜索、收藏和启动游戏** · 用 `rbx game search` 搜公开游戏，为收藏设置中文昵称，再用 `rbx play` 启动 Roblox Player（Windows）。
- 💾 **管理玩家数据** · 查存档历史和排行榜，跨游戏复制 ProfileService 存档，批量清档。
- 🚀 **日常运营** · 封禁和解封玩家，调整群组角色，管理游戏内配置、A/B 实验、开发者产品和体验订阅商品。
- 📅 **管理活动和徽章** · 创建、查询、修改和删除游戏活动。查询体验的免费徽章额度，并上传图标创建徽章。
- 🔑 **管理个人 API Key** · 查询、创建、复制、编辑和删除 Key，修改权限或重新生成密钥。CLI 用 Windows DPAPI 保存新生成的密钥。
- 🌐 **同步本地化** · 管理 18 种语言的游戏标题和简介，用 DeepSeek 补齐 Studio 原生本地化表，译文随 Place 发布。
- 🎨 **处理图标与素材** · 上传个人或群组图片素材，查询异步上传结果，下载素材原图和音频。支持开发者产品图标上传和游戏图标倒计时。
- 🪟 **操作 Windows Studio** · 默认打开 Internal 权限版，也可关闭项目或发布到指定 Place。

## ✨ 亮点

- **先审阅，再执行** · 清档可预览，正式执行前会备份。发布配置前需确认草稿哈希。
- **方便接入自动化** · CLI 支持 `--json`，核心能力也可通过 TypeScript SDK 调用。

## ⚡ 快速开始

需要 Node.js 22.13+（推荐 24）。

Windows 用户可以从 [GitHub Releases](https://github.com/Hollower233/roblox-cloud-cli/releases/latest)
下载 `install-rbx.mjs`，在下载目录运行一次 `node install-rbx.mjs`。安装后打开新终端运行
`rbx --version`，版本号会带 `+build.<编号>`。后台更新器在登录 Windows 时自动启动，
每小时检查更新。之前使用 `npm link` 的用户可在 [安装说明](docs/cli-reference.md#安装与启动) 查看迁移命令。

从源码开发，或使用 macOS/Linux 时，在仓库目录运行：

```sh
npm ci
npm run build
npm link
rbx --help
```

Windows 上运行 `rbx auth cookie set`，输入 Roblox 会话 Cookie。CLI 会创建或接管名为 `RBX_CLI` 的个人 Key，并在业务命令需要时自动补齐权限。已有同名云端 Key 而本机缺少可用密钥时，初始化会重新生成密钥。配置后运行 `rbx universe scan` 建立游戏目录，再用 `rbx universe list` 查看。

手动管理 Key 可用 `rbx auth set`。CI 或 macOS/Linux 可以使用 `ROBLOX_API_KEY`。用 `rbx auth check` 检查当前生效的 Key 和权限。

[📚 命令参考](docs/cli-reference.md)

Studio Internal 补丁更新后的定位与扩匹配见 [Internal 补丁维护](docs/studio-internal.md)。
