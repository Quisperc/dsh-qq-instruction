# ADR-015：QQ 会话工具面收窄的正确实现（restrict 只遮全局）

- 状态：已落地
- 日期：2026-12-02
- 取代：ADR 中「给 agent 装 allow 白名单」的旧做法（2026-11-14 ~ 2026-12-01）

## 背景：一个持续三天的「改了不生效」

whale 从 0.14 起给 QQ 会话装两层保护：`tools.guard()`（执行期拦截）+ `tools.restrict({ allow })`（可见面收窄）。迁到官方 QQ Bot 协议后，**收窄一直不生效**：会话日志里 `request/header` 永远是 47 个工具，含 `terminal_*` / `gh_*` / `ralph`。

排查过程（三次误判，值得记录）：

| 轮次 | 假设 | 证伪方式 | 结论 |
|---|---|---|---|
| 1 | 会话没被识别成 QQ | 临时 trace 写文件 | `isQqAgent=true`，识别没问题 |
| 2 | 白名单里有旧工具名 → 「全有或全无」整体跳过 | trace `hideTools` 返回值 | 换成官方工具名后**仍然**跳过，理由是「read/write/edit 未注册」 |
| 3 | **restrict 的语义理解错了** | 读 `cordis_inspect` 的 Service 契约 | 真相在这里 |

## 根因：`restrict` 遮不住 scoped 注册

`tools` 服务的官方契约（0.2.2-rc.5，`Service` inspect 原文）：

> `restrict(filter)` — Restrict **global** tools for the calling agent scope. Empty filters, unknown names, **scope-local names**, and reserved transport names fail. Restrictions intersect; **scoped registrations remain visible**.

也就是说：

- agent preset 里挂的插件（`dsh-tool-fs` / `dsh-tool-ask-user` / `dsh-tool-todo`）把 `read` / `write` / `edit` / `read_image` / `ask_user_question` / `todo_write` 注册在**agent scope**里 —— 这些 `restrict` **根本遮不掉**，只能靠 preset 的 `plugins` 列表决定；
- 宿主插件（记忆、QQ 官方插件、GitHub、终端、会话查询、ralph、团队任务…）注册的是**全局工具** —— 这些才是 `restrict` 的作用对象。

旧实现用 `definitions()`（**不带 scope**，即全局视图）去校验白名单，发现 `read/write/edit` 不在全局里 → 判定「白名单未注册齐全」→ 按「宁可不动也不缩表」的原则整体跳过。于是这套保护在官方协议下**从未真正生效**，而它不报错、不告警，只是安静地什么都不做。

## 决策

工具面 = **preset 决定的 scoped 工具** ∪ **全局工具**。因此收窄分两层做：

1. **scoped 层（能力由 preset 决定，代码不改）**
   preset 的 `plugins` 列表就是白名单：`persona` / `agent-instructions` / `time-context` / `tool-fs` / `tool-ask-user` / `tool-todo` / compaction。
   代码只做一件事：**校验**——`CORE_ALLOW` 里属于 scoped 的那些（`read/write/edit/read_image/ask_user_question/todo_write`）必须在可见集合里，缺了就是 preset 配错，明确报出来。
2. **global 层（用 deny 精确遮）**
   取全局工具名集合，减去白名单里允许的全局工具（`qqbot_send_file`、`qq_voice`、`memory_*` 8 项），剩下的**全部 deny**。
   用 `deny` 而不是 `allow`：只会命中真实存在的全局名字，**不会因为某个插件没装而整体抛错**——这同时解决了「卸载 voice 后收窄失效」的耦合问题。

白名单本身分两层（沿用 ADR 前的设计）：

- `CORE_ALLOW`（15）：`qqbot_send_file` + 6 个 scoped 读写/提问/待办 + 8 个记忆工具；
- `OPTIONAL_ALLOW`（1）：`qq_voice`——装了才 deny 其余、没装也不影响。

## 结果

改完后第一次重载，对存量 QQ 会话立即生效：

```json
{ "ok": true, "hidden": 35,
  "denied": ["workspace_gate","session_search","session_event_search","session_trace",
             "session_event_trace","session_event_read","working_directory","terminal_open",
             "terminal_send","terminal_read","terminal_signal","terminal_close","terminal_list",
             "user_terminal_list","user_terminal_read","create_worktree","ralph","team_task_create",
             "team_task_list","team_task_get","team_task_update","pr_create","pr_merge","pr_update",
             "gh_review","review_post","gh_issue","issue_open","issue_comment","issue_close",
             "gh_search","gh_repo","gh_file","gh_repo_search","gh_checks"] }
```

另外两处随手修掉的隐患：

- `hideToolsAtFirstStep` 现在保存 `restrict` 返回的 disposer，名单变化时**先撤旧层再装新层**，不会层层叠加；
- 重载时对存量 agent 直接 `hideNow`，不必等用户发下一条消息。

## 教训（给后来者）

1. **`restrict` 不是「万能遮罩」**：它只管全局注册。要减少 scoped 工具，唯一办法是改 preset。
2. **校验必须用对视图**：`definitions()` 是全局视图，`definitions(agent)` 才是这个会话看到的全集。用错视图会得到「工具没注册」的假象。
3. **保护性逻辑静默失败最危险**：这套保护连续三天「看起来在工作」，实际一次都没生效。凡是「失败就跳过」的守卫，都必须把失败原因打出来（本次靠临时 trace 才看见）。
