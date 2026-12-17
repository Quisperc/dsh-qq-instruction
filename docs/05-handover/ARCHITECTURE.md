# QQBot 架构说明（写给完全不懂的人）

> 适用环境：DSH `0.3.0-rc.3`（兼容范围 `>=0.2.2-rc.5 <0.4.0`） · profile `web` · `@tencent-connect/dsh-qqbot 0.5.6` + `dsh-qq-whale 0.21.0` + `dsh-qq-core 0.1.2` + `dsh-qq-share 0.1.4` + `dsh-qq-image 0.3.1` + `dsh-qq-voice 0.5.1` + `dsh-qq-vault 0.7.2`
> 最后核对：**2026-12-17**（NapCat/OneBot 已完全移除，当前走**官方 QQ Bot 协议**；旧栈冻结在 tag `napcat-final`，决策见 [ADR-014](../04-explanation/decisions/ADR-014-official-qqbot.md)；DSH 0.3 适配见 [ADR-021](../04-explanation/decisions/ADR-021-dsh-0-3-upgrade.md)）
> 读者：第一次接手这台机器的人／Agent。**读完这篇再动手**；操作细节在 [`OPERATIONS.md`](./OPERATIONS.md)。

---

## 0. 先看一张图

```
   QQ 用户（私聊 / 群聊）
        │
        │  ① 用户在 QQ 里发消息
        ▼
┌──────────────────────────────┐
│  QQ 开放平台                  │   ② 平台判断这条消息推不推给机器人
│  api.bot.qq.com               │      · 群里：**只推 @ 机器人的**（除非申请「全量群消息」）
│                              │      · 私聊：只推已与机器人发起过对话的用户
└──────────┬───────────────────┘
           │ ③ 出站 WebSocket（机器人主动连平台，**不需要公网 IP**）
           ▼
┌──────────────────────────────┐
│  dsh-qqbot（官方插件）         │   ④ 归一化消息、语音转文本、下载图片
│  @tencent-connect/           │   ⑤ 按「群/人」找会话，没有就新建一个 agent
│   dsh-qqbot 0.5.6            │      会话 id = session-<uuid>，header.agentPreset=qq
└──────────┬───────────────────┘
           │ ⑥ ctx.agents（DSH 的 Agent 运行时）
           ▼
┌──────────────────────────────┐
│  DSH（0.3.0-rc.3, :3080）     │   ⑦ preset `qq` 决定「挂哪些插件、带什么系统提示」
│  ├─ preset qq（whale 提供）    │   ⑧ dsh-qq-whale 收窄工具面（白名单 22 项）
│  ├─ 工具与记忆（meow-memory）  │   ⑨ 调模型生成回复
│  └─ LLM：deepseek-official/  │
│      deepseek-flash          │
└──────────┬───────────────────┘
           │ ⑩ 回复走同一条 WebSocket 发回 QQ
           ▼
      QQ 用户看到回复（文字 / 图片 / 文件 / 语音）
```

**一句话**：机器人主动连 QQ 平台，消息进来交给 DSH 的某个 Agent 处理，回复原路发回去。
**没有 NapCat、没有反向代理、没有第二条连接。**

---

## 1. 一句话总览

> 用**腾讯官方的 QQ Bot 协议**，把 QQ 私聊/群聊接进 DSH；`dsh-qq-whale` 负责「QQ 会话只能用该用的工具」，收发/语音/文件/收图由官方插件负责，发图/表情包/生图由 `dsh-qq-image` 负责，分享解析由 `dsh-qq-share` 负责。

---

## 2. 组成部件：谁负责什么、不负责什么

| 部件 | 版本 | 负责 | **不负责** |
|---|---|---|---|
| **QQ 开放平台** | — | 消息投递、@ 判定、权限与审核、语音自带 ASR | 不跑任何我们的代码 |
| **`@tencent-connect/dsh-qqbot`**（官方插件） | `0.5.6`（peer：`@tencent-connect/qqbot-connector@1.2.0`） | 连平台、收发消息、语音转文本、下载图片/文件、发语音/文件/图片、OpenID 白名单与配对码 | 不管人格、不管工具收窄、不往 DSH 的工作区分组注册会话 |
| **`dsh-qq-whale`**（自研） | `0.21.0` | 提供 preset `qq`；承载人设卡（preset 的 `persona.prefix`，约 4.9k 字）；把工具面收窄到 **22 项**（scoped 缺项只告警 + 全局 `deny`，缺工具不再跳过）；新会话自动归入 `QQ_msg` 工作区 | 不管收发、不做 TTS、不改别的插件配置 |
| **`dsh-qq-core`**（自研） | `0.1.2` | QQ REST/媒体下载/peer 反查的通用底座，被 `share` 与 `image` 复用；REST/token 走 `api.bot.qq.com`；自身不注册工具、没有插件条目 | 不含业务、不含配置 |
| **`dsh-qq-share`**（自研） | `0.1.4` | `share_post`：推文链接 → 正文/图片/视频，原生媒体流发到当前会话 | 不管别的域名/平台（provider 可扩展） |
| **`dsh-qq-image`**（自研） | `0.3.1` | `image_send` / `sticker_manage` / `image_generate`：发图、表情包库、云端生图；发送节流 | 不自动扫描收图（默认关，由模型 `collect`） |
| **`dsh-qq-voice`**（自研） | `0.5.1` | TTS 合成：文本 → WAV 落盘 `QQ_msg/voice-out/` → 返回路径；**不发送** | 不直接发消息（发送交 `qqbot_send_file`） |
| **`dsh-qq-vault`**（自研） | `0.7.2` | 逐项备份/恢复：`im-qqbot`/`whale`/`voice` 配置 + 人格卡 | 不提供任何运行时功能；配置键清单以插件 `lib/items.js` 为准 |
| **meow-memory** | `0.35.x` | 跨会话记忆，按工作区存 `QQ_msg/.dsh-meow/memory.db` | 不区分群聊/私聊（同一份记忆） |
| **DSH** | `0.3.0-rc.3` | Agent 运行时、会话存储、工具注册、Host 与 Web UI（含具名路由鉴权） | 不直接连 QQ |
| **LLM** | `deepseek-official/deepseek-flash` | 生成回复 | — |

**已彻底移除**：`@sputnikzaychik/dsh-qq-bot`（NapCat 通道）、旧 `dsh-qq-voice 0.3.x`（自建第二条 WS 发送）。
profile 里的配置块、软链与反代配置都已清理，`dump-config` **零警告**。旧栈只存在于 git tag `napcat-final`。

---

## 3. 一次消息的完整生命周期

| # | 发生什么 | 关键点 / 出问题时的表现 |
|---|---|---|
| 1 | 用户在 QQ 发消息 | 群里**必须 @ 机器人**；私聊需先与机器人发起过对话 |
| 2 | QQ 平台决定是否投递 | 没投递 = 平台侧就没到，DSH 里什么都不会发生 |
| 3 | 机器人→平台的 **WebSocket**（出站）收到事件 | 连接断了会重连；判断是否连上见 OPERATIONS §5.8 |
| 4 | 官方插件归一化消息 | 语音 → 读 QQ 的 `asr_refer_text`，渲染成 `[Voice message] <文本>`（`voiceSource: stt\|asr\|fallback`） |
| 5 | 按「会话键」找会话，没有就建 agent | 会话 id 形如 `session-<uuid>`；`cwd` = `QQ_msg`；`session.header.agentPreset='qq'` |
| 6 | 组系统提示 | preset `qq` 提供风格锚点（「你是群里的聊天搭子，不是助手」）+ 插件的 `groupPrompt`/`directPrompt` + DSH 自身段落 |
| 7 | **工具面收窄** | `dsh-qq-whale` 在 agent 创建时装执行期守卫；首个 `pre-step` 把白名单外的工具从可见列表摘掉 |
| 8 | 调模型 | 模型看到的是**收窄后**的工具 + 系统提示 + 历史 + 记忆 |
| 9 | 模型产出回复 | 可能带工具调用（读文件、记忆检索等） |
| 10 | 回复发回 QQ | 文字直接发；**语音=发一个音频文件**（插件按扩展名分流 `.mp3/.wav/.ogg/.aac/.silk/.amr → sendVoice()`）；图片/表情包走 `image_send`（或 `qqbot_send_file`）；文件走 `qqbot_send_file` |

---

## 4. 认证与权限（三层，别混）

### 4.1 第一层：机器人身份（AppID / AppSecret）

| 项 | 在哪 |
|---|---|
| `appId` / `appSecret` | profile 的 `- id: im-qqbot` 段；AppSecret 在 [q.qq.com](https://q.qq.com) 机器人「开发设置」里，**只显示一次** |
| 失效表现 | 连不上平台；`/proc/<pid>/net/tcp` 里看不到到 `api.bot.qq.com` 的 ESTABLISHED 连接 |

> 常见事故：把安装命令 `@tencent-connect/dsh-qqbot@latest` 粘进了 `appSecret` 字段。**密钥应是 32 位左右的随机串**，不是包名。

### 4.2 第二层：谁能跟机器人说话（OpenID 白名单）

| 概念 | 说明 |
|---|---|
| **OpenID** | 平台给每个用户/群发的**不透明 ID，不是 QQ 号**，也不是群号 |
| 三种模式 | `access.c2cMode` / `access.groupMode`：`open`（默认）/ `allowlist` / `disabled` |
| 怎么加白名单 | ①**配对码**：在设置里生成，让用户在对应对话里发给机器人；② 手动按 OpenID 批量添加；③ 导出/复制 |
| 平台还有一道闸 | 群里**只推 @ 机器人的消息**；插件的 `requireMention: false` 只是「收到后不过滤」，**不能让平台多推** |

### 4.3 第三层：这个会话能用哪些工具（preset + whale）

| 机制 | 谁提供 | 作用 |
|---|---|---|
| preset `qq` | `dsh-qq-whale` | 决定**挂哪些插件行**、系统提示带什么 |
| `tools.guard()` | `dsh-qq-whale` | **执行期**拦截：白名单外的调用被拒（安全底线） |
| `tools.restrict()` | `dsh-qq-whale` | **改可见名单**：模型连 schema 都看不到（省 token、少干扰） |
| 白名单 | `dsh-qq-whale` 的 `DEFAULT_ALLOW` | **22 项**，见 [`03-reference/tool-surface.md`](../03-reference/tool-surface.md) |

> ⚠️ `preset` **不等于**沙箱：它只决定挂哪些行，不收窄全局注册的工具。真正的收窄是 whale 的 guard/restrict。

---

## 5. 为什么不再用 NapCat / OneBot

旧链路是 `NapCat → OneBot 11 正向 WS → @sputnikzaychik/dsh-qq-bot`。放弃它的三个硬理由（均为实测）：

| # | 缺口 | 后果 |
|---|---|---|
| 1 | **入站把音频丢了** | `record` 段被渲染成 `[语音]`，拿不到音频 URL → **STT 无法实现** |
| 2 | **出站没有发送入口** | 适配器底层支持 `record`，但插件只暴露 text/image 工具、没有发送路由、不提供任何 Cordis 服务 |
| 3 | 于是只能**自建第二条 WS** | 为了让语音能发出去，我们写了一个「只发不收」的辅助连接 + 一套权限节流逻辑——复杂度全来自前两条 |

官方协议把这三条一次性解决：入站自带 `asr_refer_text`、出站原生 `sendVoice()`、传输本身就是一条出站 WebSocket。

> 完整决策、证据与迁移阶段见 [ADR-014](../04-explanation/decisions/ADR-014-official-qqbot.md)。旧线路由代码冻结在 tag `napcat-final`。

**能力上的净减**（要有心理准备）：

| 能力 | 现状 |
|---|---|
| 群主动消息 | QQ 官方对「主动推送」有平台侧限制；`proactiveDelivery.externalTurns` 只控「非 QQ 输入的回合」 |
| 偷表情包 | 依赖 OneBot 的图像元数据（`sub_type`/`summary`），官方协议下**不可用** |
| 群聊能力 | 可能需要在开放平台申请/提审，取决于机器人类型 |

---

## 6. 常见误解（每条都踩过）

1. **「群里发消息它没反应 = 坏了」** —— 错。平台**只推 @ 的消息**，没 @ 就永远收不到。
2. **「OpenID 就是 QQ 号」** —— 错。OpenID 是平台给的匿名 ID；拿不到就用**配对码**加白名单。
3. **「会话 id 是 `qqbot-` 开头」** —— 错（那是旧 OneBot 通道）。官方插件铸的是 **`session-<uuid>`**，所以「这是不是 QQ 会话」只能靠 **`session.header.agentPreset === 'qq'`** 判断。
4. **「装进 dependencies 就等于启用」** —— 错。还要在 `dsh.profile.bundles` 里登记、并在配置里挂载。
5. **「改完配置立刻生效」** —— 不一定。preset/工具面在**建会话时**定型；已经在跑的会话要等重建。
6. **「人格卡只读 `persona/whale.md` 就行」** —— 错。生效值是 preset 的 `persona.prefix`（正文从 `whale.md` 同步过去）；只改 md 文件不改 preset，鱼还是旧性格。
7. **「工具面看工具数就行」** —— 不够。会话日志里的 `request/header` **只在 header 变化时追加**，可能沿用旧的一份；要判断收窄，看最新 header 里有没有 `terminal_open`/`bash`/`subagent`。

---

## 7. 目录与文件索引

| 东西 | 路径 | 说明 |
|---|---|---|
| **用户配置层（最重要）** | `/data/dsh/profiles/web/cordis.patch.yml`（600） | 官方插件的 `- id: im-qqbot`（appId/appSecret/preset/cwd/requireMention）、whale 等都在这里 |
| profile 清单 | `/data/dsh/profiles/web/package.json` | `dependencies` + `dsh.profile.bundles` |
| **QQ 工作区** | `/data/dsh/home/Documents/deepseek-harness/QQ_msg` | agent 干活的地方；含独立记忆库 `.dsh-meow/` |
| 会话日志 | `/data/dsh/sessions/--data-dsh-home-Documents-deepseek-harness-QQ_msg--/` | 每个会话一个目录（`session-<uuid>/session.v4.jsonl.zstd`） |
| 工作区注册表 | `/data/dsh/storages/workspace.json` | `tables.workspaces[<id>].sessionIds`；**官方插件不写这里**，所以新会话会掉「未分组」 |
| 仓库（源码 + 文档） | `/data/dsh/home/QQBotV2/dsh-qq-instruction` | `packages/`、`docs/`、`scripts/`、`persona/` |
| 旧方案归档 | tag `napcat-final`（仓库内） | 需要回退时的完整快照 |

**看日志技巧**：会话日志是 zstd 压缩的，`cat` 是乱码。用 Node 解：

```bash
node -e "const z=require('node:zlib'),f=require('fs');process.stdout.write(z.zstdDecompressSync(f.readFileSync(process.argv[1])).toString())" <文件>
```

---

## 8. 进程边界

```
1Panel 容器
├── docker-entrypoint.sh
│    ├── dsh web（主进程，:3080）   ← DSH 本体、插件、会话、QQ 连接都在这个进程里
│    └── caddy（反代，对外 HTTPS）
└── （没有 NapCat、没有 adapter 子进程）
```

三点实用含义：

1. **QQ 连接在主进程里**：主进程挂了就全停（容器重启即可）。
2. **不需要公网 IP**：连接方向是「我们连出去」。
3. **`/tmp` 会随容器重启清空**：要留的东西写 `/data/dsh/home` 下面。

---

## 9. 出问题时按这个顺序查

1. **平台有没有投递**：群里是否 @ 了？私聊是否已发起过对话？QQ 开放平台控制台有没有事件记录？
2. **连接是否活着**：`/proc/<pid>/net/tcp` 里有没有到 `api.bot.qq.com` 的 ESTABLISHED（域名解析结果以本机为准）—— 详见 [`OPERATIONS.md` §5.8](./OPERATIONS.md)
3. **入站到没到 DSH**：`QQ_msg` 工作区下有没有新的 `session-*` 目录？有目录没回合 = 卡在建 agent。
4. **工具面对不对**：最新 `request/header` 里工具数应为 **22**；出现 `terminal_open`/`bash`/`subagent` 就是没收窄（成因见 [ADR-015](../04-explanation/decisions/ADR-015-tool-surface-restrict-semantics.md)；缺工具不再导致跳过见 [ADR-022](../04-explanation/decisions/ADR-022-fail-closed-tool-surface.md)）。若只有 21 项且缺 `qqbot_send_file`，是官方插件首启漏注册——按 OPERATIONS §5.8 重载 `@tencent-connect/dsh-qqbot`；此时收窄仍生效。
5. **人格对不对**：系统提示里有没有「你是群里的聊天搭子」与大肥鱼人设卡（两段都应在）。

> 别在运行中的会话里 kill 主进程：容器会跟着停。要重启请在 1Panel 面板操作。

---

## 10. 已验证能力清单（2026-12-17 复核）

> 每条都注明**证据形态**——照这个去会话日志里核对，不要凭感觉。会话日志：
> `$DSH_HOME/sessions/--…QQ_msg--/session-<uuid>/session.v4.jsonl.zstd`（zstd 压缩的 JSONL）。

| # | 能力 | 一句话结论 | 证据形态 |
|---|---|---|---|
| 1 | **私聊** | 能收能回，每个 peer 一条稳定会话 | 会话目录出现；`turn/start` ≥1 且 `turn/end.reason.kind == "completed"` |
| 2 | **群聊** | 能收能回，但**必须 @**（平台只投递 @ 消息） | 同上；群里不 @ 时**连会话目录都不会新建** |
| 3 | **入站语音（ASR）** | 你发语音，QQ 平台侧先转写成文字再投递 | 首条 `user/message` 正文含 `[Voice message]`，并带 `- ASR: <文本>` |
| 4 | **出站语音（两步）** | `qq_voice` 只合成落盘，`qqbot_send_file` 才发送 | `tool/call qq_voice` → `tool/result {ok:true, path:"…/voice-out/qqvoice-*.wav"}` → `tool/call qqbot_send_file` → `tool/result "已发送 … → c2c:<openid>"` |
| 5 | **工具面 22 项** | 收窄真的生效（不是"看起来生效"） | 真机 QQ 会话 `session-69924a19…` 的最新 `request/header` 的 tools 数组**长度 = 22**（8 scoped + 14 全局），且不含 `apply_patch` |
| 6 | **人设卡注入** | 4497 字人设卡每轮都在系统提示里 | `system/message` 正文同时含「聊天搭子」与「大肥鱼」 |
| 7 | **会话自动归组** | 新会话直接进 `QQ_msg` 工作区，不掉「未分组」 | `storages/workspace.json` 的 `tables.workspaces["3106434f…"].sessionIds` 含该会话 id |

**未逐一真机验证**（官方插件有配置项，但没测过）：图片理解（`vision.*` + `qqbot_describe_image`）、文件/视频接收上限（`media.*`）、主动推送（`proactiveDelivery`）、配对码绑定流程。写这些能力时要标「具备配置项，未验证」。

> **2026-12-17 DSH 0.3.0-rc.3 升级后复验**：文字消息、入站图片 `read_image`（4 次）正常；`verify:official` 15/15；真机 `verify-live` 15/15（带 1Panel 代理令牌）；`dsh-qq-vault` live 6/6。升级后未重新触发 `share_post` / `image_send` / `image_generate` / `qq_voice` 的真机调用——这些目前只有升级前实测与当前单测/工具在位作为证据。
