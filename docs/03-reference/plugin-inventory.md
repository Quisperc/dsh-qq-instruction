# 插件清单（现行）

> 截至 **2026-12-17**：一套 QQ 机器人 = **1 个官方通道 + 5 个自有插件 + 1 个共享底座**。
> 想知道每个工具归谁管 → [工具面](./tool-surface.md)。

## 1. 这些包各管什么

| 包 | 版本 | 负责 | 明确不负责 |
|---|---|---|---|
| `@tencent-connect/dsh-qqbot` | 0.5.5 | QQ 收发、会话映射、媒体下载、语音发送、OpenID 准入 | 工具面、人格 |
| `dsh-qq-whale` | 0.20.0 | preset `qq`、人设卡（`persona.prefix`）、工具面收窄、会话自动归组 | 收发、TTS |
| `dsh-qq-core` | 0.1.1 | QQ REST / 媒体下载 / peer 反查的共享底座（被 `share` 与 `image` 复用，无插件条目） | 业务、工具、配置 |
| `dsh-qq-share` | 0.1.4 | `share_post`：推文链接 → 正文/图片/视频，原生媒体流发到当前会话 | 其他平台（provider 可扩展） |
| `dsh-qq-image` | 0.3.1 | `image_send` / `sticker_manage` / `image_generate`：发图、表情包库、云端生图 | 自动扫描收图（默认关） |
| `dsh-qq-voice` | 0.5.1 | TTS 合成并落盘，返回文件路径 | **发送**（那是 `qqbot_send_file` 的事） |
| `dsh-qq-vault` | 0.7.1 | 逐项备份/恢复：`im-qqbot` / `whale` / `voice` 配置 + 人格卡 | 运行时功能 |

依赖关系：`whale` 提供 `preset: qq`，**官方插件的配置指向它**；`voice` 依赖官方插件的 `qqbot_send_file` 完成最后一步发送；`share` / `image` 依赖 `dsh-qq-core` 的 transport / media / peer（peerDependencies 声明 `dsh-qq-core`）。

## 2. 怎么看「现在装了什么」

三种方法，按可靠度排序：

| 方法 | 怎么做 | 能看到 |
|---|---|---|
| 宿主查询 | `plugin_manager` 的 `list_plugins` / `list_bundles` | 条目、启用状态、`fiberPhase`（`active` 才算真跑起来） |
| 组合配置 | `dsh --profile web --dump-config` | 最终合并后的配置（含各插件 config） |
| GUI | 侧栏「插件」→ 第三方在底部「已安装插件」 | 同上，人眼友好 |

> 「装了」不等于「跑起来了」：`Config` 有 schema 只说明配置能读，**要看 `fiberPhase=active`**。

## 3. 哪些包不该再出现

| 包 | 状态 |
|---|---|
| `@sputnikzaychik/dsh-qq-bot` | ❌ 已移除（OneBot 时代） |
| `dsh-onebot-hub` / `dsh-qq-extras` | ❌ 早已移除 |
| `dsh-qq-voice` 旧版（0.3.x） | ❌ 已被 0.4.x 取代（只合成、不发送） |

旧栈整体冻结在 git tag **`napcat-final`**，仅作考古，不要再装。

## 4. 参考

- 结构：[架构说明](../05-handover/ARCHITECTURE.md)
- 安装与卸载顺序：[安装 §7](../01-tutorial/installation.md)
- 市场发布：[运维手册 §6](../05-handover/OPERATIONS.md)
