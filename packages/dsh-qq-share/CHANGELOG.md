# 变更记录 · dsh-qq-share

本文件只记**这个包**的变化。仓库级变更见根目录 `CHANGELOG.md`。

## [0.1.4] - 2026-12-17

适配 DSH `0.3.0-rc.2`。

### Changed

- `engines.dsh` / `dsh.compatibility.dsh` 改为 `>=0.2.2-rc.5 <0.4.0`，peer
  `@deepseek-ai/dsh-tools` 范围同步放宽到 `<0.4.0`
- `engines.node` 对齐 DSH 0.3 要求的 `^24.22.3 || >=26.13.1`
- 代码无需改动：客户端只用 `React.createElement/useState/useEffect`，工具注册与
  `exec.agent.session.id` 在目标版本仍成立

## [0.1.0] - 2026-12-05

首个版本：**Twitter/X 链接 → 原生媒体流发到当前 QQ 会话**。

### Added
- 工具 `share_post(url, send?)`：解析推文正文/作者/互动数据/图片/视频，发到当前 QQ 会话
- provider 注册表（`lib/providers/index.js`）：`register` / `match`，未知域名返回 `null`
- fxtwitter provider（`lib/providers/twitter.js`）：`GET https://api.fxtwitter.com/2/status/<id>`，
  防御性解析 `media.all` / `photos` / `videos` 缺失的情况
- QQ REST 客户端（`lib/transport.js`）：token 缓存到 `expires_in-120s`、401 强制重取一次；
  `msg_type=2` 发 markdown、`/files` 上传字节（`srv_send_msg:false`）、`msg_type=7` 发媒体
- 会话反查（`lib/peer.js`）：从 `~/.dsh-qqbot/model-prefs.json` 反查 `c2c/group + openid`
- markdown 渲染（`lib/render.js`）：作者/正文截断/互动数据（`1.2万` 形式）/原链接；
  视频降级时追加「点链接看原推」
- 媒体下载（`lib/media.js`）：流式体积检查，超限立刻 cancel，不下载完再判断
- 配置（`lib/config.js`）：`enabled/appId/appSecret/timeoutMs/maxImageMB/maxVideoMB/maxImages/maxVideoSeconds/maxTextChars`
- bundle 补丁 `cordis.patch.yml`、中英文 locale、README（含扩展 provider 的三步）

### Notes
- **不用图床**：QQ 对外网图片域名回 40034141，改为自己上传字节走 `msg_type=7`
- 只发主动消息，不启 WebSocket，不碰官方 QQ 插件的连接与会话状态
- 测试：`node --test test/*.test.mjs`，全部 mock fetch，不连真网
