# ADR-022：工具面收窄改为 fail-closed（缺工具不再整体跳过）

- 状态：已落地（whale 0.21.0，2026-12-17）
- 日期：2026-12-17
- 关系：修订 [ADR-015](./ADR-015-tool-surface-restrict-semantics.md) 中「`CORE_ALLOW` 缺项就整体跳过」的保守策略；不改变「preset 控 scoped + deny 精确遮全局」的原则

## 背景

2026-12-17 用户把本机 DSH 从 `0.2.2-rc.5` 升级到 `0.3.0-rc.3`。重启后（05:24Z 进程启动）首条 QQ 消息的 `request/header` 显示 **51 个工具**，且缺少 `qqbot_send_file`；而正常应为 **22 项**。

排查结论：

1. 官方 `@tencent-connect/dsh-qqbot`（当时 0.5.5，最新 0.5.6 亦同）只声明 `inject = ['agents']`，但在 `registerSendFileTool()` 里用 `ctx.get('tools')` 注册工具。DSH 0.3 启动时 `tools` 服务晚于 `agents` 就绪，注册被静默跳过（源码里会打 warn「tools 服务不可用，qqbot_send_file 工具未注册」）。
2. whale 的 `hideTools()` 把 `qqbot_send_file` 算在 `CORE_ALLOW` 里；只要它不在 agent 的可见集合里，就返回 `{ok:false, reason:'preset 缺少 N 项核心工具'}`，**整轮跳过 restrict**。
3. 执行期 `tools.guard()` 仍然生效（未白名单的调用会被拒），但模型看得见 51 个工具的 schema，工具面收窄和 token 预算全部失效。重载 `@tencent-connect/dsh-qqbot` 后 `qqbot_send_file` 恢复，工具面回到 22 项。

因此「因为官方工具丢失而跳过 restrict」**不正常**：一个可选/外部插件缺工具，变成了所有全局工具暴露的开关；而这正是本该避免的失败模式。

## 决策

1. **缺项只告警，不再放弃收窄**：`hideTools()` 始终按当前实际全局工具名计算 `deny = 全局 − 白名单`；`CORE_ALLOW` 缺项写入 `missingCore` 并打 warn。`deny` 只针对已注册名字，缺项不会让 `restrict()` 抛错，所以没有理由整轮放弃。
2. **常驻监听 `tools/change`**：`hideToolsAtFirstStep()` 同时挂 `agent/pre-step` 与 `tools/change`；工具注册/注销后即时重算。指纹包含「白名单 + deny 集合」，`restrict()` 自己触发的事件用 busy 防重入。
3. **识别到 QQ 会话立即收窄**：`agent/created`、pre-step 识别、插件重载 retrofit 都立刻尝试一次，不再等首个 pre-step（pre-step 在本步 `tools.resolve()` 之后，只能影响下一回合）。
4. **权限层 v2 与卸载失效**：层指纹带 `LAYER_VERSION = 2`，行为变化后重载会拆掉旧层；插件卸载时清空存量 agent 的指纹，避免「重载后 guard 已被撤但指纹相同、`guardAgent()` 提前返回而不再重装 guard」。
5. `CORE_ALLOW` 的语义收敛为「诊断用的核心清单」；`OPTIONAL_ALLOW` 继续自动降级。白名单 22 项与 preset 的 scoped 工具不变。

## 为什么不是别的方式

| 方案 | 为什么不选 |
|---|---|
| 把 `qqbot_send_file` 移到 `OPTIONAL_ALLOW` | 能解决这一次，但任何其他 `CORE_ALLOW` 缺项（如 preset 的 `tool-fs` 缺失、记忆插件缺失）仍会让整轮收窄跳过；根因是「全有或全无」的条件 |
| 缺项时改用 `allow` 模式 | `restrict({ allow })` 遇到未注册名字会抛错；正是 2026-11-14 缩成 8 项事故的根因，ADR-015 已否决 |
| 改官方插件加 `tools` 到 `inject` | 是上游应修的问题，但不在本仓库可改范围；且我们仍需要自己的 fail-closed 行为 |
| 只修官方启动时序 | 解决不了本插件对「任一核心工具缺失」的过度反应，也不能覆盖插件被卸载/重载、工具中途注册等场景 |

## 代价

- 工具缺失时 QQ 会话照常收窄（可能少一个官方工具但**不泄漏其他工具**）；缺什么看 `missingCore` 告警即可。
- `tools/change` 会影响每个长期存活的 QQ agent；每次事件重算两次工具清单（开销很小），并需防 `restrict()` 自己触发的重入。
- 每次权限层实现语义变化要递增 `LAYER_VERSION`，否则存量 agent 会继续用旧层直到改白名单。

## 验证

- 单测：whale 80 项（79 pass / 1 skip），新增「缺官方工具仍收窄」「核心工具缺失仍收窄」「`tools/change` 持续跟随」「restrict 自触发不重入」「agent/created 立即收窄」「卸载重载重装 guard」「deny 变空撤旧层」等回归
- 真机：`verify:official` 15/15；QQ 会话 `session-69924a19…` 最新 `request/header` = 22 项；升级后 10:38Z 文本与 10:52–10:54Z 文本/`read_image` 均正常
- 代验证缺口：本次升级后未重新触发 `share_post` / `image_*` / `qq_voice` 的真机调用（工具在位、单测通过）；官方插件启动漏注册工具的上游问题仍在（0.5.6 同）

## 回滚

`git revert` 对应提交即可恢复旧的「CORE 缺项跳过」行为；whale 的版本回到 0.20.0。注意回退后官方插件再次漏注册 `qqbot_send_file` 时，QQ 会话工具面会重新膨胀到 51 项。
