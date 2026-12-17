# 变更记录 · dsh-qq-image

本文件只记**这个包**的变化。仓库级变更见根目录 `CHANGELOG.md`。

## [0.3.1] - 2026-12-17

适配 DSH `0.3.0-rc.2`。

### Changed

- `engines.dsh` / `dsh.compatibility.dsh` 改为 `>=0.2.2-rc.5 <0.4.0`，peer
  `@deepseek-ai/dsh-tools` 范围同步放宽到 `<0.4.0`
- `engines.node` 对齐 DSH 0.3 要求的 `^24.22.3 || >=26.13.1`
- 代码无需改动：工具注册、`exec.agent.session.id` 与 REST 发送链路在目标版本仍成立

## [0.1.0] - 2026-12-09

首个版本：**发图（本地/网络/表情包/云端生图）+ 自动收图**。

### Added
- 工具 `image_send(source, tag?, caption?)`：四种来源统一发送
  - `path`：本地绝对路径，直接读字节上传（不依赖 `qqbot_send_file` 的路径白名单）
  - `url`：http(s) 图片，流式下载 + 体积上限
  - `sticker:<名字或标签>` / 裸 `sticker`（配合 `tag`）：从表情包库取，裸 sticker 随机抽
  - `generated:<prompt>`：先调生图再发
- 工具 `sticker_manage(action, …)`：`list` / `add` / `tag` / `remove` / `stats`；
  sha256 去重、标签累加、软上限只警告不删
- 工具 `image_generate(prompt, size?, save?)`：`POST {gen.baseUrl}/images/generations`，
  兼容 `data[0].b64_json` 与 `data[0].url`；`save=true` 同时入库
- 表情包库（`lib/library.js`）：`stickerDir/<name>.<ext>` + `index.json`
  （`{version:1, items:{<sha256>:{name,tags,bytes,addedAt,mime}}}`），
  索引损坏自愈为空索引，名字冲突加 `-2` 后缀
- 自动收图（`lib/collect.js`）：每 5s 扫 `collect.sourceDir` 的新增图片 →
  入库（tag 含 `auto`）；首次只建基线、`cooldownSec` 限频、异常全部吞掉
- 火山方舟生图（`lib/generators/ark.js`）：OpenAI 兼容请求格式，两种响应都兼容
- 配置（`lib/config.js`）：`enabled/appId/appSecret/timeoutMs/maxImageMB/stickerDir/
  stickerMaxFiles/stickerMaxMB/collect.*/gen.*`，全部 volatile 热更新
- bundle 补丁、中英文 locale、README、单测（node --test，全部 mock）

### Notes
- 发送走 `dsh-qq-core` 的 REST 客户端：`uploadMedia(file_type=1)` → `sendMedia(msg_type=7)`，
  不启 WebSocket、不碰官方插件连接、不依赖图床
- 不设表情包体积硬阈值（旧版 90KB 硬删的坑），超软上限只在 list/stats 返回 `warning`
- 自动收图用「扫目录」而非入站事件：官方插件不暴露收图回调，不去改上游
