# whale-guard：QQ 会话的工具面守门机制

> 截至 **2026-12-17**，宿主 DSH `0.3.0-rc.3`，插件 `dsh-qq-whale 0.21.0`。
> DSH 0.3 的工具注册表 API 变化（`definitions()` → `getAll(scope)`）与 `tool-fs.applyPatch` 默认值变化，见 [ADR-021](../04-explanation/decisions/ADR-021-dsh-0-3-upgrade.md)；缺工具不再跳过收窄见 [ADR-022](../04-explanation/decisions/ADR-022-fail-closed-tool-surface.md)。
> 本文写给**接手的人**：它为什么存在、怎么工作、出了事从哪查。
> 设计决策的来龙去脉不在这里重复，见 [ADR-010](../04-explanation/decisions/ADR-010-restricted-preset-for-qq.md)、[ADR-012](../04-explanation/decisions/ADR-012-whale-preset-only.md)、[ADR-015](../04-explanation/decisions/ADR-015-tool-surface-restrict-semantics.md)。

---

## 1. 一句话

**它保证 QQ 会话只能看到、也只能调用「QQ 场景该用的工具」**，由两层组成：

| 层 | 机制 | 作用 |
|---|---|---|
| 可见面 | `tools.restrict({ deny })` | 模型根本看不到不该用的工具（省 token、少误触） |
| 执行面 | `tools.guard(fn)` | 就算模型硬发起调用，也会被拒绝（第二道防线） |

两层都装在**每个 QQ 会话自己的 `agent.ctx`** 上，不是全局开关。

---

## 2. 为什么需要它

两条前提，缺一条这事就不必存在：

1. **preset 只决定「挂哪些插件」，不收窄宿主全局工具。**
   preset 能控制的是 agent scope 里的 scoped 注册（`read`/`write`/… 来自 `dsh-tool-fs` 这些插件）；
   但记忆、GitHub、终端、会话查询、ralph 这些工具是**宿主全局注册**的，任何 preset 都管不到。
   实测：只写 preset 时，QQ 会话的 `request/header` 里能看到 47 个工具，含 `terminal_*`、`gh_*`。
2. **官方协议的会话不是 `qqbot-*` 前缀。**
   官方插件铸的 id 是 `session-<uuid>`，所以「按 id 前缀认 QQ 会话」的办法失效——
   识别必须靠会话头里的 `agentPreset`。

---

## 3. 识别时序（关键，历史上踩过两次）

```
┌──────────────┐
│  agent/created│  ← 新会话 或 恢复会话
└──────┬───────┘
       │
       ├─ isQqAgent?  (session.header.agentPreset === 'qq')
       │     ├─ 是 ──► guardAgent()：装 guard + 立即尝试收窄 + 归组   ✓
       │     └─ 否 ──► 挂一个【一次性 agent/pre-step】再认一次
       │                 │
       │                 ├─ 认出来了 ──► guardAgent() + 解绑
       │                 └─ 还是不是 ──► 解绑，不留钩子
       │
       └─ 插件重载时另有 retrofit：对 agents.list() 里所有 QQ agent 直接 guardAgent()（立即收窄）
```

**为什么要「再认一次」**：会话**恢复**时，`agent/created` 触发的那一刻 `session.header` 还没恢复完，
`agentPreset` 是空的——直接判会判成「不是 QQ 会话」，于是守卫、收窄、归组全都不装。
2026-12-02 的现象就是：消息进来后工具面还是 47 项，重载插件后靠 retrofit 才认出。

**为什么识别到就立刻收窄**：`agent/pre-step` 发生在本步 `tools.resolve()` 之后，只靠 pre-step 要等**下一轮**才生效。
所以 `agent/created`、pre-step 识别、插件重载 retrofit 都会立刻尝试一次 `restrict`，把这一轮也救回来；
之后由 `tools/change` 与 pre-step 兜底校正（ADR-022）。

> 判「是不是 QQ 会话」的正确字段：`agent.session.header.agentPreset`。
> **不是** `session.meta`（读它永远是 `undefined`，守卫会静默不装）。

---

## 4. 两层保护对照

| | `tools.guard(fn)` | `tools.restrict({ deny })` |
|---|---|---|
| 作用点 | 每次**调用**执行前 | 每次**组装请求**时 |
| 能挡住 | 白名单外的一切调用 | 白名单外的**全局**工具从 schema 里消失 |
| 挡不住 | schema 仍可见（模型看得见、点了才被拒） | **scoped 注册遮不掉**（见下） |
| 失败表现 | 工具返回「QQ 场景：工具 X 不可用」 | 未生效时模型仍看得到全部工具 |
| 依赖 | `agent.ctx.get('tools').guard` | `agent.ctx.get('tools').restrict` |
| 生效时机 | 装上即生效 | 识别到会话立即一次 + 常驻 `tools/change` + 每个 `pre-step` 校正 |

### 4.1 `restrict` 的官方语义（最容易搞错的地方）

DSH 的 `tools` 服务契约原文：

> `restrict(filter)` — Restrict **global** tools for the calling agent scope. … Restrictions intersect; **scoped registrations remain visible**.

翻译成人话：**它只能遮宿主全局注册的工具，遮不掉 agent scope 里的 scoped 注册。**
`read`/`write`/`edit`/`read_image`/`ask_user_question`/`todo_write` 是 preset 挂的插件注册在 agent scope 的，
`restrict` 对它们**无效**——要减它们唯一办法是改 preset 的 `plugins` 列表。

所以本插件的做法是：

| 层 | 谁负责 | 怎么做 |
|---|---|---|
| scoped（8 个） | preset 的 `plugins` 列表 | 代码只**检查**：缺了报 warn（`missingCore`），**不阻断**收窄（ADR-022） |
| 全局（14 个允许） | 本插件 | `deny = 全部全局工具 − 白名单允许项`（实测包含 `terminal_*`、`gh_*`、`pr_*`、`ralph`、`session_*`、`create_worktree`、`workspace_gate`、`team_task_*` 等） |

**为什么用 `deny` 而不是 `allow`**：`allow` 会校验「名单里的名字是否存在」，某个插件没装就整轮抛错；
`deny` 只针对**真实存在**的全局名字，插件缺失自然不影响。这一条同时解决了「卸载 voice 后收窄整体失效」，
也让官方插件启动漏注册 `qqbot_send_file` 时**仍然能收窄**（2026-12-17 实测：旧逻辑会暴露 51 项，新逻辑最多 21 项）。

---

## 5. 白名单分层

| 层 | 数量 | 内容 | 缺了怎么办 |
|---|---|---|---|
| `CORE_ALLOW` | 15 | `qqbot_send_file` + 6 个 scoped（`read`/`write`/`edit`/`read_image`/`ask_user_question`/`todo_write`）+ 8 个 `memory_*` | **只告警**（`missingCore`）；收窄照常生效，按当前实际全局工具面 deny |
| `OPTIONAL_ALLOW` | 7 | `qq_voice`、`web_search`、`web_fetch`、`share_post`、`image_send`、`sticker_manage`、`image_generate` | **自动降级**；缺项不进入 `deny`，收窄照常生效 |

设计意图：**保护不能因为某个插件/工具缺席就整体失效**。
2026-12-02 之前是「一项缺失就整体跳过」，结果卸载 voice 会让收窄静默失效三天；
2026-12-17 官方插件漏注册 `qqbot_send_file` 又触发了同一模式（且把工具面放大到 51 项），因此改成缺项只告警（ADR-022）。

白名单定义在 `lib/config.js`，可运行时通过配置 `allowTools` 覆盖（volatile，改完下一条消息生效）。

---

## 6. 生命周期、热更新与卸载

### 6.1 双属主

guard 装在 **`agent.ctx`** 上（属于会话），disposer 同时存进**插件自己的 `ctx.effect`**。
任一侧卸载都能撤：插件被卸 → `disposeAll()` 撤掉所有 guard；agent 被回收 → agent.ctx 释放时自动撤。
这是 DSH practices 第 8/19 条的要求，也是 2026-11-15「改了逻辑但老会话按旧规则跑」事故的修复。

### 6.2 热更新（配置改了要立刻生效）

- 配置**每次现读**，绝不在安装时快照（agent 长期存活，快照等于与配置脱钩）；
- `pre-step` 和 `tools/change` 都算「白名单 + deny」指纹，**变了才动手**，且**先撤旧 restrict 层再装新层**（避免层层叠加）；
- `tools.restrict()` 自己也会触发 `tools/change`，用 `busy` 防重入；
- 权限层指纹带 `LAYER_VERSION`（当前 2），实现语义变化后热重载会拆旧层重装；
- 插件卸载时清空存量 agent 的层指纹，重载后会重新安装 guard（修复「guard 已撤但指纹一致，`guardAgent` 提前返回」）；
- 插件重载时对存量 agent 跑 retrofit，立即收窄，不用等用户发消息。

### 6.3 卸载顺序（错了会让 QQ 通道瘫痪）

whale 同时提供 preset `qq`，而官方插件配置里写着 `preset: qq`。
**先卸 whale → preset 消失 → 会话创建失败**（每条消息都回内部错误）。

正确顺序：

| 步 | 动作 | 验证 |
|---|---|---|
| 1 | 把 `im-qqbot.preset` 改成 `standard` 或删掉该键 | `dsh --profile web --dump-config` 看到 `preset` 已变 |
| 2 | 发一条 QQ 消息 | 能正常回话（此时工具面是全量，属预期） |
| 3 | 卸 whale（`plugin_manager remove_bundle` 或设置页停用） | 会话仍能创建 |
| 4 | 想恢复就装回来，再把 `preset` 改回 `qq` | 新会话工具面回到 22 |

---

## 7. 排障清单

### 7.1 工具面没收窄（`request/header` 远多于 22 个）

按这个顺序查，别跳步：

| # | 检查 | 判据 |
|---|---|---|
| 1 | **是不是读错了事件** | `request/header` **只在 header 变化时追加**，旧的不代表现在。看最新一条 |
| 2 | **工具清单是不是读错了视图** | 可见集合必须用 `getAll(agent)`（旧版本 `definitions(agent)`）；不传 scope 的 `getAll()` 是全局视图，用来算 deny |
| 3 | **核心工具是否缺失** | warn 里出现「核心工具缺失 N 项（…）」→ 看 `missingCore`：缺 scoped 检查 preset 的 `plugins`；缺 `qqbot_send_file` 重载官方 qqbot 插件；**此时收窄仍在生效**，不是跳过理由 |
| 4 | **deny 名单是不是空了** | 白名单把全局工具全包含了 → `deny.length === 0`，属正常但不该发生 |
| 5 | **会话是不是刚创建的** | created 时已立即尝试收窄；若当时 `restrict` 还不能用，`tools/change` / 下一轮 pre-step 会补上 |

### 7.2 会话没归进 QQ_msg 工作区

| # | 检查 | 判据 |
|---|---|---|
| 1 | 工作区注册表里有没有同名路径 | `workspace.json` → `tables.workspaces[*].path` |
| 2 | 归组失败会不会阻塞会话 | **不会**（`void` 调用 + 失败只记 warn），所以只能查日志 |
| 3 | 磁盘与内存是否一致 | runtime 可能领先于文件；以 Web 界面显示为准，必要时重启后复查 |

### 7.3 重载插件后老会话没变化

- 先看 warn 有没有「补装存量 agent N 个」；
- 再看 agent 是否还活着（idle 会被回收，回收后再来消息就是新 agent，走 `created` 路径）；
- 最后确认 `mode` 不是 `off`、`allowTools` 非空。

### 7.4 想看真相

插件不写日志文件。需要取证时：临时在关键路径加 `appendFileSync('/tmp/x.log', …)`，重载插件读文件，
**定位完立刻删**（删完跑一遍测试，避免误删相邻的真实调用——2026-12-02 踩过）。

---

## 8. 代码地图

| 文件 | 管什么 | 关键符号 |
|---|---|---|
| `packages/dsh-qq-whale/lib/agent-guard.js` | 识别、guard、restrict、热更新 | `isQqAgent`、`installGuard`、`planHide`、`hideTools`、`hideToolsAtFirstStep`、`installAgentGuard`、`signatureOf`、`LAYER_VERSION` |
| `packages/dsh-qq-whale/lib/workspace-group.js` | 会话归组 | `attachSessionToWorkspace` |
| `packages/dsh-qq-whale/lib/config.js` | 白名单与配置 | `CORE_ALLOW`、`OPTIONAL_ALLOW`、`DEFAULT_ALLOW`、`MODES`、`PRESET_ID`、`readConfig`、`wantsHide` |
| `packages/dsh-qq-whale/cordis.patch.yml` | preset `qq` 的插件清单 | 决定 8 个 scoped 工具 |
| `packages/dsh-qq-whale/test/agent-guard.test.mjs` | 行为契约 | 识别、双层降级、名单热更新、disposer 回收 |

---

## 9. 未验证 / 已知边界

| 项 | 状态 |
|---|---|
| `workspaceRegistry` 未在 `inject` 声明 | 归组走可选降级；精简宿主（无该服务）时归组不生效，但不影响其它功能 |
| scoped 工具的动态增删 | preset 是会话创建时锁定的，改 preset 只影响**新会话**（DSH 语义，不是本插件的限制） |
| guard 对并发调用的行为 | 未单独压测；按 DSH 的 `checkGuards` 语义是逐次同步判断 |
| 官方插件启动漏注册 `qqbot_send_file` | 上游问题（0.5.5/0.5.6 只 `inject ['agents']`）；whale 不再因此跳过收窄，但该工具本身要重载官方插件才回来 |

---

## 附录 A：22 个工具的来源（谁注册的、能不能遮）

| # | 工具 | 注册方 | 层级 | 由谁决定可见 |
|---|---|---|---|---|
| 1 | `read` | `dsh-tool-fs` | scoped | preset `plugins` |
| 2 | `write` | `dsh-tool-fs` | scoped | preset `plugins` |
| 3 | `edit` | `dsh-tool-fs` | scoped | preset `plugins` |
| 4 | `read_image` | `dsh-tool-fs` | scoped | preset `plugins` |
| 5 | `ask_user_question` | `dsh-tool-ask-user` | scoped | preset `plugins` |
| 6 | `todo_write` | `dsh-tool-todo` | scoped | preset `plugins` |
| 7 | `web_search` | `dsh-tool-web` | scoped | preset `plugins`（2026-12-02 加回，ADR-016） |
| 8 | `web_fetch` | `dsh-tool-web` | scoped | preset `plugins`（同上） |
| 9 | `qqbot_send_file` | `@tencent-connect/dsh-qqbot` | 全局 | whale 白名单 |
| 10 | `qq_voice` | `dsh-qq-voice` | 全局 | whale 白名单（可选层） |
| 11 | `share_post` | `dsh-qq-share` | 全局 | whale 白名单（可选层） |
| 12 | `image_send` | `dsh-qq-image` | 全局 | whale 白名单（可选层） |
| 13 | `sticker_manage` | `dsh-qq-image` | 全局 | whale 白名单（可选层） |
| 14 | `image_generate` | `dsh-qq-image` | 全局 | whale 白名单（可选层） |
| 15–22 | `memory_search` / `memory_read` / `memory_remember` / `memory_update` / `memory_project` / `memory_find_similar` / `memory_dream` / `memory_home` | `meow-memory` | 全局 | whale 白名单 |

**读法**：前 8 个想减 → 改 preset；后 14 个想减 → 改 whale 的 `allowTools`。**方向别搞反**（ADR-015 的教训）。

> ⚠️ **scoped 工具也必须进 allowTools**：`restrict` 遮不到它们，但 `guard` 是**执行期白名单**——
> 不写进去，模型看得见、一调用就被拒。2026-12-02 真机踩到：`web_search` 报「QQ 场景：工具不可用」。

## 附录 B：一次真实的 deny 快照（2026-12-02）

收起 35 个全局工具，名单如下（可作为「有没有意外变短」的基线）：

```
workspace_gate  session_search  session_event_search  session_trace  session_event_trace
session_event_read  working_directory  terminal_open  terminal_send  terminal_read
terminal_signal  terminal_close  terminal_list  user_terminal_list  user_terminal_read
create_worktree  ralph  team_task_create  team_task_list  team_task_get  team_task_update
pr_create  pr_merge  pr_update  gh_review  review_post  gh_issue  issue_open
issue_comment  issue_close  gh_search  gh_repo  gh_file  gh_repo_search  gh_checks
```

**变短的常见原因**：对应插件被卸载（正常，如卸 GitHub 插件）、或工具改名（要同步白名单）。

## 附录 C：会话归组时序

```
QQ 消息进来
   │
   ▼
agents.create/resume(preset=qq)  ──►  agent/created
   │                                      │
   │                                      ├─ isQqAgent(header.agentPreset==='qq')?
   │                                      │      ├─ 是 → guardAgent()（立即收窄）
   │                                      │      └─ 否 → 挂一次性 agent/pre-step 再认
   │                                      │
   │                                      ▼
   │                              attachSessionToWorkspace()
   │                                      │
   │                                      ├─ 按 session.header.cwd 找同名 workspace
   │                                      ├─ 找到 → await workspace.attachSession(id)
   │                                      └─ 失败 → logger.warn（绝不阻塞会话创建）
   ▼
回合继续（工具面已收窄）
```

幂等交给 `attachSession` 自己判——**不要**先读 `workspace.sessionIds` 预判（那是按 header 索引过滤的 getter，会话未登记时会误导，见 ADR-015）。
