# QQBot（大肥鱼）—— DSH 上的 QQ 机器人

在 DeepSeek Harness（DSH）上用 **QQ 官方 Bot 协议**运行的 QQ 群/私聊机器人：有人格（大肥鱼），能收发文字、图片、语音与文件，并通过自研插件提供分享解析、发图/表情包、TTS 合成与配置备份。

> **版本基线（2026-12-17）**：DSH `0.3.0-rc.3` · `@tencent-connect/dsh-qqbot 0.5.6` · `dsh-qq-whale 0.21.0` · `dsh-qq-core 0.1.2` · `dsh-qq-share 0.1.4` · `dsh-qq-image 0.3.1` · `dsh-qq-voice 0.5.1` · `dsh-qq-vault 0.7.2` · `meow-memory 0.35.x`
> 旧的 NapCat/OneBot 通道已彻底移除，历史见 git tag `napcat-final` 与 [ADR-014](docs/04-explanation/decisions/ADR-014-official-qqbot.md)；旧文档归档在 [docs/99-archive/](docs/99-archive/README.md)。

## 快速入口

| 我要… | 去哪 |
|---|---|
| **第一次接手 / 换人 / 换 Agent** | [`docs/05-handover/ARCHITECTURE.md`](docs/05-handover/ARCHITECTURE.md) → [`OPERATIONS.md`](docs/05-handover/OPERATIONS.md) |
| 改配置 / 装插件 / 排障 / 回滚 | [`docs/05-handover/OPERATIONS.md`](docs/05-handover/OPERATIONS.md)（**操作唯一真源**） |
| 看 QQ 会话能用哪些工具 | [`docs/03-reference/tool-surface.md`](docs/03-reference/tool-surface.md) · [`whale-guard.md`](docs/03-reference/whale-guard.md) |
| 加功能 / 发版前查该动哪些文件 | [`docs/05-handover/CHANGE-PLAYBOOK.md`](docs/05-handover/CHANGE-PLAYBOOK.md) · [`FEATURE-CHECKLIST.md`](docs/05-handover/FEATURE-CHECKLIST.md) |
| 贡献规范与仓库流程 | [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`docs/05-handover/CONVENTIONS.md`](docs/05-handover/CONVENTIONS.md) |
| 全部文档 | [`docs/README.md`](docs/README.md) |
| 旧版本文档 | [`docs/99-archive/README.md`](docs/99-archive/README.md) |
| 当前待办 | [`TODO.md`](TODO.md) |
| 最近变更 | [`CHANGELOG.md`](CHANGELOG.md) |

## 组成

| 组件 | 版本 | 作用 |
|---|---|---|
| `@tencent-connect/dsh-qqbot`（官方） | 0.5.6 | QQ 连接、收发消息、语音转文本、媒体下载/发送、OpenID 准入 |
| `dsh-qq-whale`（自研） | 0.21.0 | preset `qq`、人设卡、工具面收窄（22 项，fail-closed）、会话归组 |
| `dsh-qq-core`（自研库） | 0.1.2 | REST/媒体/peer 共享底座（被 share/image 复用；不注册插件条目） |
| `dsh-qq-share`（自研） | 0.1.4 | `share_post`：推文 → 正文/图片/视频原生媒体 |
| `dsh-qq-image`（自研） | 0.3.1 | `image_send` / `sticker_manage` / `image_generate` |
| `dsh-qq-voice`（自研） | 0.5.1 | `qq_voice`：TTS 合成并落盘，发送交给 `qqbot_send_file` |
| `dsh-qq-vault`（自研） | 0.7.2 | 设置页逐项备份/恢复（配置 + 人格卡 + 记忆） |
| `meow-memory` | 0.35.x | 工作区级跨会话记忆 |

**工具面**：QQ 会话默认可见 **22 项** = 8 个 preset scoped 工具 + 14 个全局白名单；`guard` 管执行期、`restrict` 管可见性。说明见 [tool-surface.md](docs/03-reference/tool-surface.md)。

**REST 域名**：`dsh-qq-core` 与官方插件 0.5.6 统一走 `https://api.bot.qq.com`（2026-08-10 起 QQ 开放平台统一域名；旧 `api.sgroup.qq.com` 仍可通但属遗留域）。

## 安装

完整的安装、配置与卸载顺序见 [`docs/01-tutorial/installation.md`](docs/01-tutorial/installation.md)。最短路径：

1. 在 DSH profile 安装官方通道 `@tencent-connect/dsh-qqbot`（会带上 peer `@tencent-connect/qqbot-connector`）；
2. 安装自研包：`dsh-qq-whale`、`dsh-qq-share`、`dsh-qq-image`、`dsh-qq-voice`、`dsh-qq-vault`，以及共享库 `dsh-qq-core`（core 不是独立插件条目）；
3. 按安装文档填 profile 的 `cordis.patch.yml`（`im-qqbot` 与各插件配置段）；
4. 运行 `npm run verify:official` 和（1Panel 部署带代理令牌）`node scripts/verify-live.mjs` 做真机自检。

**发现页索引**：`https://quisperc.github.io/dsh-qq-instruction/market/index.json`（本仓库 `main` 分支 / GitHub Pages 自动构建）。

## 当前状态与边界

- 2026-12-17 已升级到 DSH `0.3.0-rc.3` 并完成真机验收：`verify:official` 15/15、工具面 22 项、vault `verify-live` 15/15；文字与 `read_image` 实测正常。
- `dsh-qq-whale 0.21.0` 起收窄为 **fail-closed**：缺工具只告警、不再整体跳过 `restrict`（见 [ADR-022](docs/04-explanation/decisions/ADR-022-fail-closed-tool-surface.md)）。官方插件 `0.5.5/0.5.6` 在 DSH 重启后首启可能漏注册 `qqbot_send_file`（上游问题）；重载 `@tencent-connect/dsh-qqbot` 可恢复。
- `share_post` / 发图生图 / 语音合成等：工具在位、单测通过；**升级后的实际使用留待后续验证**（用户 2026-12-17 决定）。
- 本仓库只维护**自研 QQBot 插件**；官方插件与其它第三方插件（`dshmarket`、`dsh-relay` 等）不在维护范围。

## 规范与安全

- 改动前读 [`CONTRIBUTING.md`](CONTRIBUTING.md)；设计决策只走 [`docs/04-explanation/decisions/`](docs/04-explanation/decisions/README.md)（ADR 只增不改）。
- **仓库不含真实凭据**。真实配置在部署机的 `$DSH_HOME/profiles/web/cordis.patch.yml`；任何 token、`appSecret`、`apiKey` 都不进仓库/文档/截图，需要时只用环境变量传入并在输出中脱敏。
- 不改 `node_modules`、不写补丁脚本；第三方插件问题走上游或配置。

## 许可

代码/文档：[`LICENSE`](LICENSE)（MIT）；人格形象与人格卡：[`LICENSE-PERSONA`](LICENSE-PERSONA)（CC BY-NC-SA 4.0）。
