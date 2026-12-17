# QQ 会话的工具面（tool surface）

> 截至 **2026-12-17**，官方 QQ Bot 协议：`@tencent-connect/dsh-qqbot 0.5.6` + `dsh-qq-whale 0.21.0` + DSH `0.3.0-rc.3`。
> 本文回答一个问题：**QQ 群/私聊里，那条鱼能用哪些工具？看得见与用得了有什么区别？**

> 🕚 **旧版说明（NapCat/OneBot 时代）已作废**：`qqbot`/`qq_draw`/`qq_sticker`/`qq_voice`/`qq_history`/`qq_websearch` 等工具随旧插件一起移除。若在别处看到 25 项白名单，那是历史记录。

---

## 1. 一句话结论

**工具面 22 项 = 它能执行的 = 它能看见的**（8 项 preset 提供的 scoped + 14 项全局白名单，默认 `mode: hide`）。

> ⚠️ **关键语义（ADR-015）**：`tools.restrict` **只能遮"全局注册"的工具**，遮不掉 agent scope 里的 scoped 注册。
> 工具面 = **preset 提供的 scoped 工具**（read/write/edit/read_image/ask_user_question/todo_write/web_search/web_fetch，由 preset 的 `plugins` 列表决定）
> + **宿主全局工具**（记忆、QQ 官方、GitHub、终端、会话查询、ralph…，用 deny 精确遮掉白名单外的）。
> 想减少前者只能改 preset；后者由 whale 的 deny 名单负责。机制的完整说明见 [`whale-guard.md`](./whale-guard.md)。
执行期由 `tools.guard()` 兜底：白名单外的调用即使被发起也会被拒。

---

## 2. 两层机制（必须分清）

| 机制 | 谁装 | 何时生效 | 效果 |
|---|---|---|---|
| `tools.guard(fn)` | `dsh-qq-whale` 的 `agent/created` 监听 | agent 一创建就装（并对**存量 agent 补装**） | **执行期拦截**：白名单外的调用返回拒绝文案，不隐藏 schema |
| `tools.restrict({deny})` | 同上，识别到 QQ 会话立即应用 + 常驻 `tools/change` + 每个 pre-step 按指纹校正 | 指纹（白名单 + deny）变了先撤旧层再装新层 | **改可见名单**：只遮**全局**工具；scoped 由 preset 决定 |

**为什么要两层**：

- **deny 模式**：只遮实际存在的全局工具；白名单里写不存在的名字不会导致 `restrict` 抛错或整轮跳过（2026-11-14 allow 模式缩成 8 项事故的根因已避开）。
- **缺工具不再整体跳过**（[ADR-022](../04-explanation/decisions/ADR-022-fail-closed-tool-surface.md)）：`CORE_ALLOW` 缺项（例如官方插件启动漏注册 `qqbot_send_file`）只告警，仍按当前全局工具面收窄；`OPTIONAL_ALLOW` 缺项自动降级。
- 白名单分两层：`CORE_ALLOW`（15，仅用于缺失诊断）+ `OPTIONAL_ALLOW`（7：`qq_voice`、`web_search`、`web_fetch`、`share_post`、`image_send`、`sticker_manage`、`image_generate`）。

> 实现：`packages/dsh-qq-whale/lib/agent-guard.js`；白名单定义：`lib/config.js` 的 `DEFAULT_ALLOW`。

### 2.1 「这是不是 QQ 会话」怎么判断

官方插件铸的会话 id 是 **`session-<uuid>`**（没有 `qqbot-` 前缀），所以判据是：

```js
agent.session.header.agentPreset === 'qq'
```

⚠️ 是 **`session.header`**，不是 `session.meta`——写成 `meta` 会永远拿到 `undefined`，守卫静默不装（2026-12-01 踩过）。

---

## 3. 工具面 22 项（默认值）

| 分组 | 工具 | 说明 |
|---|---|---|
| **QQ 出站** | `qqbot_send_file` | 发文件/图片/**语音**给当前 QQ 会话。语音按扩展名分流：`.mp3/.wav/.ogg/.aac/.silk/.amr → sendVoice()`，例如合成一个 `.wav` 发出去就是语音气泡 |
| **工作区读写** | `read` `write` `edit` `read_image` | `read_image` 用于主动打开工作区图片文件（QQ 收图由插件自己下载并交给模型，不靠它） |
| **交互** | `ask_user_question` `todo_write` | 反问与记事 |
| **分享解析** | `share_post` | 推文链接 → 正文/图片/视频并直接发到当前会话（ADR-017；全局工具，必须进 `allowTools`） |
| **发图** | `image_send` `sticker_manage` `image_generate` | 本地/网络/表情包/方舟生图（ADR-018/019）；图片走自有 REST 上传，不受 `sendFile` 白名单限制。**发图/生图/收图都由模型决定**（ADR-020：persona 显式授权 + `send.maxPerHour` 节流）：`sticker_manage(action=collect)` 取媒体目录最新一张入库（自动扫描默认关） |
| **联网** | `web_search` `web_fetch` | 查梗/时效信息（2026-12-02 加回，ADR-016）。⚠️ 它们是 **scoped**（restrict 遮不到），但**必须写进 `allowTools`**——`guard` 是执行期白名单，不写就会「看得见、一调用被拒」 |
| **记忆** | `memory_search` `memory_read` `memory_remember` `memory_update` `memory_project` `memory_find_similar` `memory_dream` `memory_home` | `meow-memory` 按工作区存放，群聊私聊共用一份 |

**刻意不在白名单**（模型连 schema 都看不到）：
`bash` · `terminal_*` · `glob` · `grep` · `subagent*` · `workflow` · `ralph` · `schedule_*` · `session_*` · `gh_*` · `pr_*` · `issue_*` · `job_*` · `goal` · `plan` · `skill` · `present` · `plugin_manager` · `create_worktree` · `workspace_gate` · `user_terminal_*` · `apply_patch`

> 官方插件注册 `qqbot_send_file` 与可选的 `qqbot_describe_image`（后者默认不在 22 项里）。**旧 `qq_*` 工具已全部不存在**，不要往白名单里加它们。
>
> DSH 0.3 的 `tool-fs.applyPatch` 默认跟随 `edit`，preset 已显式写 `applyPatch: false`；若在会话里看到 `apply_patch`，说明 preset 的 `tool-fs` 行被改坏或 DSH 默认值又变了（工具面会变 23 项）。

---

> **联网（2026-12-02 加回，ADR-016）**：`web_search` / `web_fetch` 由 preset 里的 `@deepseek-ai/dsh-tool-web` 注册（scoped），并已进入默认 `allowTools`；想关就删 preset 的 `tool-web` 行（`allowTools` 里多两个名字无害，也可一并去掉）。

## 4. 怎么改白名单

| 方式 | 怎么做 | 生效时机 |
|---|---|---|
| **设置页**（推荐） | 插件 →「QQ 群聊受限预设」→ `allowTools`，一行一个 | 下一条消息（volatile） |
| profile 配置 | `profiles/web/cordis.patch.yml` 的 `- id: dsh-qq-whale` 下写 `allowTools: [...]` | `set_bundle` 关→开 |
| 改代码默认值 | `packages/dsh-qq-whale/lib/config.js` 的 `DEFAULT_ALLOW` | 重载插件（重载后会对存量 agent 补装） |

⚠️ `allowTools` **留空 = 不限制**（等价关掉收窄），不是「什么都不许」。
⚠️ 白名单里写不存在的名字无害（deny 只看实际注册的全局工具），但 guard 会放行同名工具；加名字前仍应确认它已注册或确实打算启用。

`mode` 三选一：

| `mode` | 效果 |
|---|---|
| `off` | 完全不限制 |
| `guard` | 只做执行期拦截（模型仍看得见 schema） |
| `hide`（默认） | guard + 识别到 QQ 会话立即收窄，并随 `tools/change` / pre-step 校正 |

---

## 5. 语音 / 图片 / 文件怎么走（不需要自己造工具）

| 能力 | 路径 |
|---|---|
| **发语音** | 先有音频文件（`.wav` 等），用 `qqbot_send_file` 发 → 插件按扩展名调 `sendVoice()`。**不需要第二条 WS、不需要 silk 转码** |
| **收语音** | 平台自带 ASR：插件读 `asr_refer_text`，模型看到 `[Voice message] <文本>`；纯文本模型也能用 |
| **收图片** | 插件下载后交给会话（`media.enabled`，默认上限 200MB）；需要细看可用 `qqbot_describe_image` |
| **发图片/文件** | `qqbot_send_file`（默认启用路径白名单） |

> `dsh-qq-voice 0.3.2` 已停用：它的全部存在意义（自己连 WS 发 `record` 段）已被官方 `sendVoice()` 取代。

---

## 6. 怎么确认当前实际状态

```bash
# 1) 白名单与默认值
node -e "import('/data/dsh/home/QQBotV2/dsh-qq-instruction/packages/dsh-qq-whale/lib/config.js').then(m=>console.log(m.DEFAULT_ALLOW.length, m.DEFAULT_ALLOW))"

# 2) 组合配置里官方插件与 whale 的段
dsh --profile web --dump-config | grep -A 8 "id: im-qqbot"
dsh --profile web --dump-config | grep -A 8 "id: dsh-qq-whale"

# 3) 某次会话实际可见的工具（解压会话日志后搜 request/header）
node -e "const z=require('node:zlib'),f=require('fs');const t=z.zstdDecompressSync(f.readFileSync(process.argv[1])).toString();for(const l of t.split('\n')){if(!l.includes('request/header'))continue;const j=JSON.parse(l);console.log('工具数',(j.data.header.tools||[]).length)}" <session.v4.jsonl.zstd>
```

**判断是否真的收窄**：看最新 `request/header` 里有没有 `terminal_open` / `bash` / `subagent`。

> ⚠️ 重要陷阱：`request/header` **只在 header 变化时追加**（`reason: initial/resume/change/series`）。如果你只看到一份旧的，它可能是几轮前生成的——**以最新一份为准**，且改完配置后要**再发一条消息**才会产生新 header。

---

## 7. 已知边界

- `guard` 的拒绝文案会作为工具结果回到模型；模型可能反复重试。人设卡里已写「被拒就放弃或说明原因」。
- 若首个请求组装时 `restrict` 还没成功（极少数时序），模型可能短暂看见全量工具（执行仍被 guard 拦住）；下一次 `tools/change` / pre-step 会补上。
- 白名单里出现**未注册的工具名**不会导致跳过；缺项只 warn（见 `missingCore`），仍照常收窄。
- **官方插件漏注册 `qqbot_send_file`** 时工具面是 **21 项**（22 − 1）：whale 仍收窄，缺的那个工具不会凭空出现；重载 `@tencent-connect/dsh-qqbot` 后回到 22 项（见 OPERATIONS §5.8 ③）。
- 会话**不重建**时改配置：由于 whale 会对存量 agent 补装，guard 立即生效；可见面要等下一次 `pre-step`。
