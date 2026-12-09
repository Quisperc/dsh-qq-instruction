# dsh-qq-image · QQ 发图

给 QQBot 加发图能力：**本地文件 / 网络图片 / 表情包 / 云端生图** 都能直接发到当前 QQ 会话；
自带表情包库与「自动收图」（把官方插件落盘的图片收进库里）。

发送不走官方插件的 `qqbot_send_file`，也不依赖图床：图片字节用 QQ 的 `/files` 上传拿到
`file_info`，再以 `msg_type=7` 的原生图片消息发出（同仓 `dsh-qq-share` 的成熟路径）。
因此 **不受路径白名单限制**，也可以发 `/tmp`、工作区外的图片。

## 工具

### `image_send`

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `source` | ✅ | 四选一：本地绝对路径 / `http(s)://` URL / `sticker:<名字或标签>` / `generated:<提示词>` |
| `tag` | | 配合裸 `source="sticker"` 按标签选表情包 |
| `caption` | | 先发一句文字（markdown），再发图 |

- `sticker` 不带名字/标签时从整个库里随机抽一张。
- 返回：`{ok:true, source, bytes, messageId, sticker?}`；失败 `{ok:false, reason, message}`。
- `reason` 可能是：`disabled / missing_source / missing_prompt / missing_credentials /
  not_a_qq_session / file_not_found / empty / too_large / download_failed / sticker_not_found /
  sticker_file_missing / http_error / bad_response / send_failed`。

### `sticker_manage`

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `action` | ✅ | `list` / `add` / `tag` / `remove` / `stats` |
| `path` | add 二选一 | 本地图片绝对路径 |
| `url` | add 二选一 | http(s) 图片地址 |
| `name` | add 可选 / tag、remove 必填 | 表情包名字 |
| `tags` | add/tag | 标签数组；`tag` 是**累加去重**，不是覆盖 |
| `tag` | list | 只看带这个标签的 |
| `limit` | list | 默认 20，1–200 |

- `add` 按字节 sha256 去重：已存在返回 `{ok:true, duplicate:true, name}`，不落第二份。
- 文件名固定 `<name>.<ext>`；名字冲突自动加 `-2`、`-3` 后缀。
- `stickerMaxFiles` / `stickerMaxMB` 是**软上限**：超了只在 `list`/`stats` 返回 `warning`，
  **绝不静默删图**（旧版 90KB 硬阈值删用户图的坑不再犯）。

### `image_generate`

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `prompt` | ✅ | 生图提示词 |
| `size` | | 覆盖默认尺寸，如 `1024x1792` |
| `save` | | `true` = 同时入库（tag 含 `generated`），默认只发不存 |

请求：`POST {gen.baseUrl}/images/generations`，body
`{model, prompt, n:1, size, response_format:'b64_json'}`，头 `Authorization: Bearer {gen.apiKey}`；
兼容 `data[0].b64_json` 与 `data[0].url`（url 则再下载）。缺 key 返回 `missing_credentials`。

## 配置

| 字段 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 总开关（三个工具 + 自动收图） |
| `appId` / `appSecret` | `''` | QQ 机器人凭据，与官方插件同一个 bot；留空 → `missing_credentials` |
| `timeoutMs` | `25000` | 单次网络请求超时 |
| `maxImageMB` | `10` | 单张图片体积上限 |
| `stickerDir` | `/data/dsh/home/Documents/deepseek-harness/QQ_msg/stickers` | 表情包库目录 |
| `stickerMaxFiles` | `500` | 表情包数量软上限（只警告） |
| `stickerMaxMB` | `200` | 表情包总体积软上限（只警告） |
| `collect.enabled` | `true` | 自动收图开关 |
| `collect.sourceDir` | `/data/dsh/home/.dsh-qqbot/media` | 扫描目录（官方插件落盘位置） |
| `collect.cooldownSec` | `10` | 两次自动入库的最小间隔 |
| `gen.provider` | `ark` | 生图供应商（目前只有 ark；OpenAI 兼容端点也可，改 `baseUrl`） |
| `gen.baseUrl` | `https://ark.cn-beijing.volces.com/api/v3` | 生图接口根 |
| `gen.model` | `doubao-seedream-4-0-20260415` | 生图模型 |
| `gen.apiKey` | `''` | 生图 Bearer token（只写字段） |
| `gen.size` | `1024x1024` | 默认尺寸 |

所有字段都是 volatile：设置页改完立刻生效，不用重载插件。

## 表情包库结构

```
<stickerDir>/
  index.json                     # {version:1, items:{<sha256>:{name,tags[],bytes,addedAt,mime}}}
  开心.png                       # 文件名 = <name>.<ext>
  猫-2.jpg                       # 名字冲突时自动加后缀
```

索引损坏（非法 JSON / 结构不对）时按空索引处理并覆盖写回，不崩；图片文件仍在，可重新 `add`。

## 自动收图

官方 QQ 插件把收到的媒体落到 `~/.dsh-qqbot/media`，它不暴露入站回调（也不去改上游）。
所以这里每 **5 秒**扫一次该目录：

1. 首次启动**只记录基线**，不导入历史图（避免一开插件吞掉几百张旧图）；
2. 之后新增的 `image/*` 文件 → sha256 去重 → 入库（tag 含 `auto`）；
3. 两次入库之间至少隔 `collect.cooldownSec` 秒；
4. 所有异常（目录不存在、读失败、索引写失败）全部吞掉并记日志，绝不影响主流程。

## 安装（profile 挂载）

1. 在 profile 的 `package.json` 依赖里加：
   ```json
   "dsh-qq-image": "file:/data/dsh/home/QQBotV2/dsh-qq-instruction/packages/dsh-qq-image"
   ```
   并在 `dsh.profile.bundles` 里加 `"dsh-qq-image"`，然后 `pnpm install`。
2. 在 profile 的 `cordis.patch.yml` 里填凭据（或装好后到设置页「QQ 发图」填）：
   ```yaml
   - id: dsh-qq-image
     config:
       enabled: true
       appId: "<与官方QQ插件相同的 appId>"
       appSecret: "<同一套 appSecret>"
       gen:
         apiKey: "<火山方舟 Bearer token>"
   ```
3. 重启 DSH（或用插件页的热更新）后，模型侧出现
   `image_send` / `sticker_manage` / `image_generate` 三个工具。

## 测试

```bash
node --test test/*.test.mjs
```

全部 mock：假 fetch / 假 transport / 临时目录，不连真网、不碰真实 QQ。

## 设计说明

- **不用图床**：QQ 对外网图片域名回 `40034141`；上传字节走 `msg_type=7` 没有这个限制。
- **不做被动回复**：主动消息频控够用，也就不必为拿 `msg_id` 去改官方插件的消息链路。
- `file_type` 固定 `1`（图片）；发送顺序：可选说明文字 → 图片。
