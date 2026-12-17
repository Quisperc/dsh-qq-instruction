# 变更记录 · dsh-qq-core

本文件只记**这个包**的变化。仓库级变更见根目录 `CHANGELOG.md`。

## [0.1.2] - 2026-12-17

QQ 开放平台统一域名：REST 与 token 端点迁移到 `https://api.bot.qq.com`。

### Changed

- `API_BASE`：`https://api.sgroup.qq.com` → `https://api.bot.qq.com`
- `TOKEN_URL`：`https://bots.qq.com/app/getAppAccessToken` → `https://api.bot.qq.com/app/getAppAccessToken`
  （与官方插件 0.5.6 / SDK 1.1.0 一致；旧 `api.sgroup.qq.com` 仍可通，但属遗留域）
- `dsh-qq-share` 的 transport 单测 URL 断言同步；`dsh-qq-image` 无 URL 断言需要改

## [0.1.1] - 2026-12-17

适配 DSH `0.3.0-rc.2`。

### Changed

- `engines.dsh` 改为 `>=0.2.2-rc.5 <0.4.0`
- `engines.node` 对齐 DSH 0.3 要求的 `^24.22.3 || >=26.13.1`
- 移除未使用的 `@deepseek-ai/dsh-tools` peer 声明（本包不 import DSH 运行时）

## [0.1.0] - 2026-12-09

首个版本：QQ 官方协议的通用底座（不含业务、工具与配置）。

### Added

- `transport`：token 缓存 / 上传 / `msg_type=7` 媒体 / markdown 发送
- `peer`：从 model-prefs 反查当前会话的 c2c/group + openid
- `media`：带上限的流式下载
- `hash`：sha256 工具
