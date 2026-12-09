# ADR-018：抽 dsh-qq-core，并新增 dsh-qq-image（发图）

- 状态：已落地（core 0.1.0 / image 0.1.0 / share 0.1.3 / whale 0.19.x 白名单 22 项）
- 日期：2026-12-09

## 背景

用户要「一个能发图的插件」：本地图（表情包）、Bot 上网找的图、云端 API 生的图；并要求**不要重复造轮子**。

盘点后发现：**发送层已经存在**——`dsh-qq-share` 里的 `transport`/`peer`/`media` 就是「上传字节 → `msg_type=7` 发媒体」，图片/视频/语音通用。缺的只是「素材来源」与「图库管理」。

## 决策一：抽 `dsh-qq-core`

把 share 的三块基础能力抽成独立包（无业务、无工具、无配置）：

| 模块 | 内容 |
|---|---|
| `transport` | token 缓存、`/files` 上传、`msg_type=7` 发媒体、`msg_type=2` 发 markdown |
| `peer` | `sessionId` → `{kind, openid}`（读 `~/.dsh-qqbot/model-prefs.json` 反查） |
| `media` | 带体积上限的流式下载 |
| `hash` | sha256（图库去重） |

`share` 里三个文件改成 `export * from 'dsh-qq-core/...'` 的兼容出口——**已有调用路径不变**，单测 75 项仍全过。

**为什么不用「image 直接依赖 share」**：那会让两个业务插件互相耦合（卸 share 会带走 image 的发送能力）。core 无业务，依赖方向干净：`share → core`、`image → core`。

## 决策二：`dsh-qq-image` 三工具 + 自动收图

| 工具 | 能力 |
|---|---|
| `image_send(source)` | `path` / `url` / `sticker:<名或标签>` / `generated:<prompt>`；统一走 core 上传，**不依赖 `qqbot_send_file` 的路径白名单** |
| `sticker_manage(action)` | `list` / `add` / `tag` / `remove` / `stats`；sha256 去重、标签累加、软上限只告警 |
| `image_generate(prompt)` | 火山方舟 Seedream（`doubao-seedream-4-0-20260415`），兼容 b64/url 两种响应 |

**表情包：发送统一、管理独立**——发送就是发图，没必要多加一个工具；图库的关注点（去重/标签/容量）完全不同，所以单独一组工具。

**自动收图**：扫 `.dsh-qqbot/media/` 增量（官方插件不暴露入站回调，不改上游），sha256 去重 + 冷却限频 + `auto` 标签；首次启动只记录不导入。

## 实测（2026-12-09）

| 项 | 结果 |
|---|---|
| 本地图直发 | ✅ 上传 + `msg_type=7` 返回 messageId |
| 方舟生图 | ✅ 706KB 出图并发出 |
| 图库 | ✅ 入库 / 同图去重 / 打标签 / 按标签查 |
| 工具注册 | ✅ `listTools` 可见 `image_send`/`sticker_manage`/`image_generate` |
| 单测 | image 23 项、share 75 项全过 |

## 代价

- 多一个包（core），share 有一次迁移（已用兼容出口消化）
- 图库无 Web 界面（按用户决定：只要工具）
- 自动收图是**轮询**而非事件，最坏延迟 5 秒
