# dsh-qq-core

QQ 官方协议的**通用底座**：给 `dsh-qq-share` / `dsh-qq-image` 复用的三块能力，不含任何业务与工具。

| 模块 | 内容 |
|---|---|
| `transport` | `appId+secret` 换 token（带缓存）→ 上传字节（`/files`）→ 发媒体（`msg_type=7`）/ 发 markdown（`msg_type=2`） |
| `peer` | `agent.session.id` → `{kind, openid}`（读 `~/.dsh-qqbot/model-prefs.json` 反查） |
| `media` | 带体积上限的下载（Content-Length 先拦一刀，再流式累计） |
| `hash` | `sha256Hex` / `hashFile`（图库去重） |

约定：**不启 WebSocket**（不干扰官方插件的连接），只做 REST；凭证由调用方从自己的配置读入。
