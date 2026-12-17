# 运维手册（OPERATIONS）

> 适用环境：DSH `0.3.0-rc.3`（兼容范围 `>=0.2.2-rc.5 <0.4.0`） · profile `web` · **官方 QQ Bot 协议** `@tencent-connect/dsh-qqbot 0.5.6` + `dsh-qq-whale 0.21.0` + `dsh-qq-core 0.1.2` + `dsh-qq-share 0.1.4` + `dsh-qq-image 0.3.1` + `dsh-qq-voice 0.5.1` + `dsh-qq-vault 0.7.2`
> 最后核对：**2026-12-17**（官方 QQ Bot 协议；旧 NapCat/OneBot 栈已彻底移除，只剩 git tag `napcat-final` 作考古，决策见 [ADR-014](../04-explanation/decisions/ADR-014-official-qqbot.md)）· 每条结论都可用文中命令复验
> 读者：下一个接手这台机器的 Agent / 运维同学。**先读完第 1 节再动手。**
> 架构与数据流看 [`ARCHITECTURE.md`](./ARCHITECTURE.md)，本文只管「怎么操作、怎么排障」。

---

## 1. 环境事实表

| 事实 | 值 | 怎么验 |
|---|---|---|
| DSH 版本 | `0.3.0-rc.3` | `dsh --version` |
| DSH_HOME | `/data/dsh` | 环境变量 / entrypoint |
| profile 目录 | `/data/dsh/profiles/web` | `ls /data/dsh/profiles` |
| 用户配置层 | `/data/dsh/profiles/web/cordis.patch.yml`（权限 600） | `ls -l` |
| profile 清单 | `/data/dsh/profiles/web/package.json` | `node -e "require('/data/dsh/profiles/web/package.json')"` |
| 部署形态 | 1Panel Docker 容器 | `cat /usr/local/bin/docker-entrypoint.sh` |
| 启动方式 | entrypoint 起 `node …/dsh/lib/bin.js web --no-open --host 127.0.0.1 --port 3080`，然后 `wait` | 同上 |
| **dsh 退出即停容器** | 是（entrypoint 用 `wait -n` 等 dsh/caddy） | 同上 |
| 重启方式 | **只能走 1Panel 面板**，不要在会话里 kill 进程 | — |
| `/tmp` | **容器重启会清空** | 往 `/data/dsh/home` 写持久文件 |
| `python3` | **不存在（只有 node）** | `which python3` → 空 |
| Node | `v24.24.0` | `node -v` |
| QQ 通道 | 官方插件 `@tencent-connect/dsh-qqbot 0.5.6`（peer：`@tencent-connect/qqbot-connector 1.2.0`） | `dsh --profile web --dump-config \| grep -A6 "id: im-qqbot"` |
| QQ 上游 | **QQ 开放平台** `api.bot.qq.com`（WebSocket + REST + token 统一域；旧 `api.sgroup.qq.com` / `bots.qq.com` 仍通但属遗留；出站连接无需公网 IP） | 见 §5.8 的连接检查 |
| 机器人身份 | `appId` + `appSecret`（q.qq.com「开发设置」，Secret 只显示一次） | profile 的 `- id: im-qqbot` 段 |
| 会话 id 形态 | `session-<uuid>`（**没有** `qqbot-` 前缀） | `ls /data/dsh/sessions/…QQ_msg--/` |
| QQ 工作区 | `/data/dsh/home/Documents/deepseek-harness/QQ_msg` | `ls` |
| 会话日志 | `/data/dsh/sessions/--data-dsh-home-Documents-deepseek-harness-QQ_msg--/` | `ls -t` |
| 文档真源 | `github.com/Quisperc/dsh-qq-instruction`（公开，clone 无需令牌） | — |
| 本机工作副本 | `/data/dsh/home/QQBotV2/dsh-qq-instruction` | `git -C … log -1` |

> 端口/路径只写上面这些。没有写出来的，就是没确认过——**不要猜**。

---

## 2. 改配置的三条路

### 2.1 设置页（推荐给「调参」）

```
DSH Web UI → 设置 → 插件 → <插件> → 配置区
```

- 写回 `/data/dsh/profiles/web/cordis.patch.yml` 里**该插件自己那一段**，不动别人的。
- 标了 `.volatile()` 的字段**热生效**，不用重启；非 volatile 字段走 Loader 生命周期（可能需要重挂）。
- 权限仍是 600，别改成 644（里面有 token）。

### 2.2 直接改 profile 的 `cordis.patch.yml`（推荐给「加插件 / 改组合」）

```bash
cp -a /data/dsh/profiles/web/cordis.patch.yml \
      /data/dsh/profiles/web/cordis.patch.yml.bak-$(date +%m%d%H%M%S)
$EDITOR /data/dsh/profiles/web/cordis.patch.yml
```

- 它是**所有 bundle 之后**应用的用户覆盖层，按 `id` 定向覆盖。
- HMR 监听 profile patch 变化，会重新组合；**不确定是否生效就做一次 `set_bundle` 关→开**（见 2.4）。
- 校验：`cd /tmp && dsh --profile web --dump-config` 必须 `exit=0`、stderr 为空。

### 2.3 改插件包内的 `cordis.patch.yml`（推荐给「插件作者改自己」）

路径示例：`/data/dsh/home/QQBotV2/dsh-qq-instruction/packages/dsh-qq-whale/cordis.patch.yml`

- 这个文件随包升级会变；出厂默认值应放代码里，**不要**在这里写用户私有配置。
- 改完**必须** `set_bundle` 关→开（HMR 不一定重读包内补丁）；或者重启容器。
- 本机是软链安装，改工作副本里的文件 = 改「已安装」的包，**不需要重装**。

### 2.4 `set_bundle` 关→开（热重载标准动作）

用宿主工具（Web 会话里可调）：

```
plugin_manager(action="set_bundle", target="<bundle 名>", enabled=false)
plugin_manager(action="set_bundle", target="<bundle 名>", enabled=true)
```

- 返回 `application: "applied"` 才算成功；`failed` 会带 diagnostic，**先修再试**，不要连续重试。
- 效果：重读该 bundle 的补丁 + 重新组合；比重启容器安全（不会中断 Web 会话）。

---

## 3. 装一个插件的手工流程（本机**不走** pnpm）

> ⚠️ 为什么不用 `pnpm add` / `dsh plugin add`：profile 的 `node_modules/@deepseek-ai/*` 是**手工软链**到宿主安装目录，pnpm 会把它们当“多余包”清理掉，DSH 直接起不来。

| 步骤 | 命令 / 动作 | 为什么 |
|---|---|---|
| 1. 放包 | `ln -s /abs/path/to/pkg /data/dsh/profiles/web/node_modules/<pkg>` | 让 Loader 能解析到 |
| 2. 登记依赖 | 在 `profiles/web/package.json` 的 `dependencies` 加 `"<pkg>": "file:/abs/path"`（或版本号） | **插件页「已安装」只认 dependencies**（`listBundles` 用 `dependencies` 判定 installed；页面再按 `installed \|\| official \|\| error` 过滤，三者都不满足就整条不显示） |
| 3. 加入组合 | 在 `dsh.profile.bundles` 数组末尾追加 `"<pkg>"` | 不放进 bundles 就不会挂载 |
| 4. 生效 | `plugin_manager set_bundle` 关→开（首次装建议重启容器） | 重读补丁、重新组合 |
| 5. 校验 | `cd /tmp && dsh --profile web --dump-config` → `exit=0`；`plugin_manager(list_plugins)` 里该条目 `fiberPhase: active` | 只看 `status: schema` **不算**装好了（schema 可读 ≠ 激活成功） |

改 `package.json` 前先备份：

```bash
cp -a /data/dsh/profiles/web/package.json \
      /data/dsh/profiles/web/package.json.bak-$(date +%m%d%H%M%S)
```

卸载 = 反向执行 1–4：从 bundles 移除 → 从 dependencies 移除 → 删软链 → `set_bundle`/重启 → 校验。
**注意**：若该插件提供 preset 且 `agentPresetCustom` 正指向它，先改 preset 再卸，否则 QQ 每条消息都会回「内部错误」（见 5.2）。

---

## 4. 验证与回滚清单

### 4.1 配置改动

| 项 | 内容 |
|---|---|
| 验证 | `cd /tmp && dsh --profile web --dump-config > /dev/null; echo $?` → `0`；`qqbot(action=status)` → `connected: true` |
| 回滚 | `cp -a cordis.patch.yml.bak-<时间戳> cordis.patch.yml`，再 `set_bundle` 关→开 |

### 4.2 插件升级

| 项 | 内容 |
|---|---|
| 验证 | `plugin_manager(list_plugins)`：目标条目 `enabled: true`、`fiberPhase: "active"`；`node -e "console.log(require('/data/dsh/profiles/web/node_modules/<pkg>/package.json').version)"` 是新版本 |
| 回滚 | 软链装：`git -C <工作副本> checkout <旧提交>`（版本自动跟随）；包内补丁改动：`git checkout -- packages/<pkg>`；再 `set_bundle` 关→开 |

### 4.3 preset 改动

| 项 | 内容 |
|---|---|
| 验证 | `cd /tmp && dsh --profile web --dump-config \| grep -A20 "^- id: preset-<id>"` 看到预期行；新建一个会话后读 `session.v4.jsonl.zstd` 首行 `agentPreset` 是否为该 id |
| 回滚 | 删掉 `preset-*` 那几行（或注释），`set_bundle` 关→开 |

### 4.4 工具面收窄（`mode` / `allowTools`）改动

| 项 | 内容 |
|---|---|
| 验证 | 发一条 QQ 消息后读会话头（见下）：`bash` / `terminal_*` / `subagent` / `workflow` / `gh_*` / `pr_*` 应**不在**列表里，工具数降到与白名单同量级（约 20±5；收窄前实测为 82，数字随 DSH/插件版本变化，以名单为准） |
| 回滚 | 设置页把 `mode` 改成 `off`（即时生效），或改 `allowTools` → 无需重启；要彻底停用按 `packages/dsh-qq-whale/README.md` §五 的顺序 |

读会话工具面的命令：

```bash
cd /data/dsh/sessions/--data-dsh-home-Documents-deepseek-harness-QQ_msg-- && ls -t | head -3
node -e '
const fs=require("fs"),z=require("node:zlib");const d=process.argv[1];
const s=z.zstdDecompressSync(fs.readFileSync(d+"/session.v4.jsonl.zstd")).toString();
const n=new Set();
for(const l of s.split("\n")){if(!l.trim())continue;let e;try{e=JSON.parse(l)}catch{continue}
 if(e.type==="request/header"||e.type==="request/context")
  for(const m of (JSON.stringify(e).match(/"name":"([a-z0-9_]+)"/g)||[]))n.add(m.slice(8,-1));}
console.log("tools:",n.size);console.log([...n].sort().join(" "));' <会话目录名>
```

---

## 5. 故障速查表

### 5.1 QQ 不回话

| 先查什么 | 命令 / 位置 | 处理 |
|---|---|---|
| **平台有没有投递** | 群里是否 **@ 了机器人**；私聊是否已与机器人发起过对话；QQ 开放平台控制台有没有事件记录 | 平台不推 = DSH 里什么都不会发生。`requireMention:false` 只是「收到后不过滤」，**不能让平台多推** |
| 连接 | §5.8 的 `/proc/<pid>/net/tcp` 检查 | 没有到 `api.bot.qq.com` 的 ESTABLISHED = 没连上 |
| 入站到没到 DSH | `ls -t /data/dsh/sessions/…QQ_msg--/` 有没有**新的 `session-*` 目录** | 没有新目录 = 事件没进来 |
| 会话卡住 | 有目录但 `turn/start` 之后没有 `turn/end` | 看 §5.2 |
| 准入是否拦掉 | `access.c2cMode` / `access.groupMode`（`open`/`allowlist`/`disabled`）、白名单里的 **OpenID** | OpenID ≠ QQ 号；拿不到就用**配对码**加 |

### 5.2 回「内部错误（无法创建对话会话）」

**最常见原因：指向了一个不存在的 preset。** 两处来源都要看：

- 官方协议：`- id: im-qqbot` 的 `config.preset`（当前 `qq`）
- 老机制：`agentPresetCustom`（历史值，官方协议下不再必需）

```bash
grep -n "agentPresetCustom\|preset:" /data/dsh/profiles/web/cordis.patch.yml
cd /tmp && dsh --profile web --dump-config | grep -n "^- id: preset-"   # 看该 id 是否存在
```

| 处理 | 动作 |
|---|---|
| preset 被卸了/改名了 | 把 `agentPresetCustom` 清空（回落默认 `standard`），或改回存在的 id → `set_bundle` 关→开 |
| 想彻底摘掉 preset | **先**清空 `agentPresetCustom`，**再**卸提供它的插件（顺序反了会静默打断全部新会话） |

### 5.3 插件列表看不到

| 检查 | 依据 |
|---|---|
| `profiles/web/package.json` 的 `dependencies` 里有没有它 | 页面过滤条件是 `!BUILTIN && (installed \|\| official \|\| error)`；只有 bundles 没有 dependencies 会被过滤掉 |
| 显示名是不是包名 | 列表显示 `meta.title`（如「QQ 群聊受限预设（preset-qq）」），**按包名搜不到** |
| 页面缓存 | 重启后旧快照还在：点「刷新」或硬刷新标签页 |

### 5.4 工具面没被收窄

| 检查 | 说明 |
|---|---|
| 收窄是否生效 | 看会话 jsonl 的 request/header 工具数（应≈白名单条数），或设置页看 `enabled` / `allowTools` |
| 是否旧会话 | preset 在**建会话时**写进 `session.v4.jsonl.zstd` 首行，跑过回合的旧会话沿用旧配置；**新建会话**才是新工具面 |
| 收窄是否被静默跳过 | 该实现异常只 warn 不阻断（宁可不限制也不能让机器人回不了话）：查启动日志里 `[dsh-qq-whale]` 开头的行 |
| 名字被过滤 | `restrict` 遇到未知工具名会抛错，实现会先按 `tools.definitions()` 过滤；名单配错会表现为“什么都没收窄” |

### 5.5 页面白屏

| 检查 | 说明 |
|---|---|
| 最近装/改的插件是否声明了 `dsh.client` + `exports["./client"]` | 声明了就必须**真有那个文件**；缺文件 → `ClientPackageCompositionError` → 客户端 compose 失败 → 白屏 |
| 回滚 | 把该 bundle `set_bundle` 关掉，或把 `exports["./client"]` 指回一个确定存在的文件 |

### 5.6 连不上 QQ 平台

| 检查 | 处理 |
|---|---|
| **凭证形状** | `appSecret` 应该是 32 位左右随机串。**常见事故：把安装命令 `@tencent-connect/dsh-qqbot@latest` 粘进了密钥字段** |
| 到平台的 TCP 连接 | 见 §5.8；连不上先怀疑密钥/机器人被停用 |
| `appId` 与 Secret 是否同一应用 | q.qq.com 里核对；Secret 重置后旧值立即失效 |
| 改完配置是否生效 | 改 profile patch → `set_bundle` 关→开（官方插件 bundle 名 `@tencent-connect/dsh-qqbot`） |

### 5.7 `agent-preset/not-found`

含义：`agentPresetCustom`（或会话头里的 `agentPreset`）指向的 preset id 不在 registry 里。
处理同 5.2：清空或改成存在的 id；随后 `set_bundle` 关→开，并**用新会话**验证。

> 官方协议下 QQ Bot 的 preset 由 `- id: im-qqbot` 的 `config.preset` 指定（当前 `qq`），**不再依赖 `agentPresetCustom`**。两处都在时以插件配置为准。

---

### 5.8.0 一键自检（先跑这个）

```bash
npm run verify:official            # 15 项检查，失败会给出下一步提示
npm run verify:official -- --json  # 机器可读

# 真机自检（具名路由在 DSH 0.3 默认要宿主鉴权；1Panel 部署带代理令牌）
node scripts/verify-live.mjs              # 自动读 ONEPANEL_DSH_PROXY_TOKEN
node scripts/verify-live.mjs --token ...  # 或显式传 1Panel 代理令牌（不要写进仓库/日志）
```

检查内容：配置可组合 / 插件条目齐全（im-qqbot + 5 个自研插件）/ 无旧协议残留 / 版本可读 / 插件是软链（改代码即生效）/
最新 QQ 会话的 preset 与工具面（含核心工具、未暴露 terminal 等、**22 项**且不含 `apply_patch`）/ 语音产物目录。

**为什么值得跑**：这套栈里多数故障是静默的（工具面没收窄、密钥填成包名、插件是复制目录），
肉眼看不出来。脚本把它们变成可判定断言，退出码非 0 即有问题。

## 5.8 官方协议排障清单（2026-12-01 起）

#### ① 确认「连上了没」

```bash
# 找到 dsh 主进程
P=$(ls /proc | grep -E '^[0-9]+$' | while read p; do
      c=$(tr '\0' ' ' < /proc/$p/cmdline 2>/dev/null)
      case "$c" in *"@deepseek-ai/dsh web"*|*"dsh web"*) echo $p; break;; esac
    done)

# 看它到外网的 ESTABLISHED 连接（443），把对端 IP 反查域名
node -e "
const fs=require('fs');const pid='$P';
const h=h=>h.match(/../g).reverse().map(x=>parseInt(x,16)).join('.');
for(const l of fs.readFileSync('/proc/'+pid+'/net/tcp','utf8').split('\n').slice(1)){
  const c=l.trim().split(/\s+/); if(c.length<4||c[3]!=='01') continue;
  const [a,p]=c[2].split(':'); if(parseInt(p,16)!==443) continue;
  const ip=h(a);
  if(/^(43\.|129\.226)/.test(ip)) console.log('QQ API →', ip);
}"
```

| 看到什么 | 含义 |
|---|---|
| `43.154.252.109` 或 `43.129.139.74` | ✅ 连上了（`api.bot.qq.com` 的两个解析地址；以本机解析为准） |
| 什么都没打印 | ❌ 没连上 → 查 §5.6 凭证 |
| 时有时无 | 连接抖动 → 查凭证是否被重置、机器人是否被停用 |

> 采样两次（间隔十几秒）能区分「稳定连接」与「反复重连」。

#### ② 确认「入站到没到」

```bash
ls -lt /data/dsh/sessions/--data-dsh-home-Documents-deepseek-harness-QQ_msg--/ | head -5
```

- 出现**新的 `session-<uuid>` 目录** = 消息进来了（且说明会话被创建）
- 有目录但日志里 `turn/start` 后没有 `turn/end` = 卡在 agent 创建/模型调用
- 没有任何新目录 = 平台没投递（见 ①，以及「群里必须 @」）

#### ③ 确认「工具面收窄了没」

解压会话日志，看**最新一份** `request/header` 里的 `tools`：

```bash
node -e "
const z=require('node:zlib'),fs=require('fs');
const t=z.zstdDecompressSync(fs.readFileSync(process.argv[1])).toString();
let last=null;
for(const l of t.split('\n')){ if(!l.trim())continue; const j=JSON.parse(l);
  if(j.type==='request/header') last=(j.data.header.tools||[]).map(x=>x.name); }
console.log('工具数', last?last.length:'无');
console.log('含 terminal_open:', last?.includes('terminal_open'),
            '含 bash:', last?.includes('bash'),
            '含 subagent:', last?.includes('subagent'));
" <session.v4.jsonl.zstd>
```

判据：**出现 `terminal_open` / `bash` / `subagent` = 没收窄**（期望 22 项，见 [`03-reference/tool-surface.md`](../03-reference/tool-surface.md)）。

**特殊情况：工具面 21 项且缺 `qqbot_send_file`。** 这不是 whale 没收窄——是官方插件 `@tencent-connect/dsh-qqbot`（0.5.5 / 0.5.6 均只 `inject ['agents']`）在 DSH 0.3 首启时可能在 `tools` 就绪前跑完 `apply`，把 `qqbot_send_file` 静默跳过。whale 0.21.0 起即使缺它也会照常收窄（见 [ADR-022](../04-explanation/decisions/ADR-022-fail-closed-tool-surface.md)）。恢复：

```
插件面板把 @tencent-connect/dsh-qqbot 关→开（或 plugin_manager set_bundle off→on）；
发一条 QQ 消息后看最新 header 是否回到 22 项。
```

> ⚠️ **本事件只在 header 变化时追加**（`reason: initial/resume/change/series`），不是每轮都写。所以：改完配置要**再发一条消息**才会出现新 header；只看得到一份旧的是正常的。

#### ④ 确认「model 路由对不对」

会话日志里搜 `model/selection`（这才是实际路由）；`request/header` 的 `header.config.provider` 可能只是默认值（例如 `memory-agent`）。

#### ⑤ 为什么群里收不到

| 原因 | 说明 |
|---|---|
| 没 @ 机器人 | **平台只推 @ 消息**；除非在开放平台申请「全量群消息」 |
| 机器人没进该群 | 沙箱群要在开放平台配置，正式群要提审 |
| 群能力未开通 | 取决于机器人类型（频道机器人不收群消息） |
| 白名单模式 | `access.groupMode=allowlist` 且该群 OpenID 不在名单里 |

---

## 6. 数据与备份

### 6.1 运行数据

| 数据 | 路径 | 说明 |
|---|---|---|
| QQ 会话日志 | `/data/dsh/sessions/--data-dsh-home-Documents-deepseek-harness-QQ_msg--/<会话>/session.v4.jsonl.zstd` | zstd 压缩 JSONL；首行含 `agentPreset`；`request/header` 含当轮工具面 |
| QQ 工作区 | `/data/dsh/home/Documents/deepseek-harness/QQ_msg` | 含 `qq-images/`；自带独立 `.dsh-meow` 记忆库，与 Web 侧不通 |
| Web 会话 | `/data/dsh/sessions/--data-dsh-home-QQBotV2--/` 等 | 按工作区命名 |
| 宿主状态 | `/data/dsh/storages/` | 含 `workspace.json`、各插件 storage |

### 6.2 备份文件（认名字）

| 文件 | 用途 |
|---|---|
| `profiles/web/cordis.patch.yml.bak-*` | 每次改配置前的用户层快照（`bak-pre-preset-*`、`bak-pre-whale070-*` 等） |
| `profiles/web/package.json.bak-*` | 每次改依赖清单前的快照（`bak-cleanup-20261114-045938`、`bak-pre-whale-*`） |
| `/data/dsh/home/QQBot/archive/qqbot-legacy-instance-data-20261114-045941.tar.gz` | 旧微内核实例数据（`mk`/`mk-hub`/`qq-run`，2.7M，108 个文件）；回滚：`tar xzf … -C /data/dsh/home/QQBot` |
| `/data/dsh/home/QQBot/archive/qqbot-legacy-hub-20261101-010205.tar.gz` | 更早一次架构迁移前的完整快照（2.7M） |

> 备份文件里含 token 与 QQ 号，**不要**上传、不要进公开仓库。文档仓库已用 `.gitignore` 排除 `profiles/*/cordis.patch.yml`。

### 6.3 改动前的最小自检

```bash
cd /data/dsh/home/QQBotV2/dsh-qq-instruction && git status --short   # 工作副本有没有别人的改动
cd /tmp && dsh --profile web --dump-config > /dev/null; echo $?      # 改之前先确认基线是 0
```

两项都为「干净 / 0」再动手；否则先处理基线，别在脏状态下叠加改动。

## 7. 已知平台限制（2026-12-01 真机确认）

| 限制 | 证据 | 正确做法 |
|---|---|---|
| **群里只推 @ 机器人的消息**（`requireMention:false` 只是不过滤） | 官方协议行为；未 @ 时 DSH 侧无任何新会话 | 想要全量群消息需向平台申请；否则调试/使用都必须 @ |
| **C2C 私聊只对「已与机器人发起过对话」的用户推送** | 同上 | 先让用户主动发一句；或走配对码流程 |
| **访问控制按 OpenID，不是 QQ 号** | 官方插件 `access.*` 配置 | 拿不到 OpenID 就用**配对码**加入白名单 |
| 群主动消息受平台限制 | `proactiveDelivery.externalTurns` 只控「非 QQ 输入」的回合 | 不要指望用主动推送做定时播报 |
| DSH webserver **只放行 GET/HEAD**，其它方法在路由匹配前直接返回 405 | `dsh-host-webserver/lib/index.js:428,600` | 插件路由一律设计成 GET + query；需要 POST body 的需求（上传）要么换途径，要么放弃 |
| `apply` 里用到的服务必须在 `inject` 声明，否则 apply 早于服务就绪，`ctx.get()` 拿到 undefined | vault v0.1.0 的 404/405 事故：`inject = []` → 一条路由都没注册 | 声明 `inject: ['webServer']` 等；拿不到时日志必须写明「路由未注册」而不是「已挂载」 |
| 插件配置表单**不会**因为导出 `Config` 就自动出现 | whale 的配置运行时 `status: schema`，但设置页曾一度看不到 | 必须写 client 半，注入 slot `plugins.bundle.config`（`key` = 包名），内部用 `ctx.configForms.get(entryId)` 读写 |
| 单测全绿 ≠ 真机可用 | 历史上两个 bug 单测都过了 | 改完跑 `node scripts/verify-live.mjs`（15 项真机断言，只读、不发消息） |

## 8. 紧急静音 / 成本 / 指令速查

> 本节由 `docs/02-how-to/operate.md`（已归档到 [`docs/99-archive/02-how-to/operate.md`](../99-archive/02-how-to/operate.md)）的独有内容并入（2026-11-14），并按当前实现校正。

### 8.1 紧急静音（按生效速度排序）

| 顺序 | 手段 | 说明 |
|---|---|---|
| 1 | 把群/人移出白名单 | 最干净：`access.groupMode` / `access.c2cMode` 改 `allowlist` 并清空名单，或直接改 `disabled` |
| 2 | 关掉入站 | `access.c2cMode=disabled` + `access.groupMode=disabled`：任何消息都不进 DSH |
| 3 | 停插件 | 插件管理面板把 `@tencent-connect/dsh-qqbot` 关掉（连接断开，平台侧消息不再投递） |
| 4 | 停止驱动 | 停容器（面板）。**不要**在会话里 kill 主进程 |
| 5 | 群管理指令 | QQ 官方协议下机器人自带的斜杠命令（如 `/bot-status`）用于查状态，不是群管工具 |

事后复盘看 `qqbot status` 的 `stats`：`errors` / `guestBlocked` / `flowBlocked` 异常升高说明闸门在拦东西。

### 8.2 成本控制（当前配置下的真实杠杆）

| 杠杆 | 现状与做法 |
|---|---|
| 模型 | 走 `leaflow/deepseek-v4.1-flash-1017`；要换在 `llm-pi-ai` 的 providers 里加模型再切 |
| 入站媒体 | 官方插件 `media.enabled`（默认开，上限 `media.maxMB=200`）；不需要可关掉以省流量 |
| 视觉理解 | `qqbot_describe_image` 按需调用；`vision.maxBytes` / `vision.maxTokens`（默认 1024）控制单次成本 |
| 主动推送 | `proactiveDelivery.externalTurns`（默认 `c2c`）：只影响「非 QQ 输入的回合」，入站回合永远被动回复 |
| 语音 | 官方自带：出站按字数计费（`sendVoice`），入站转文本由平台完成、不额外计费我们的 token |
| 预算闸 | 给 API Key 设月度上限（服务商控制台），这是唯一硬上限 |

### 8.3 常用指令（在 QQ 里直接发）

官方插件自带斜杠命令（`scope: all`，群聊私聊都能用）：

| 指令 | 作用 |
|---|---|
| `/bot-status` | 查看当前会话状态（会话 id 前 8 位、模型、preset、消息数、最后活动） |
| `/bot-help` | 列出可用命令 |
| `/bot-model` | 切换/查看当前模型路由 |
| `/bot-preset` | 切换/查看该 peer 的 agent preset |
| `/bot-auth` | 查看/管理访问控制 |

> 命令的鉴权沿用各自的访问规则；群管理类动作（禁言/踢人）**不在**能力范围内。

## 9. 能力线现状（2026-12-01，官方协议）

| 能力 | 状态 | 说明 |
|---|---|---|
| 收发文字 / 分段 / 引用 | ✅ 可用 | 官方插件自带；群聊需 @ |
| 人格（人设卡） | ✅ 可用 | 人设卡 4497 字在 preset 的 `persona.prefix` 里，进系统提示、每轮都在（`system/message` 含「大肥鱼」） |
| 准入 / 白名单 | ✅ 可用（用 OpenID + 配对码） | `access.c2cMode` / `access.groupMode` |
| 记忆 | ✅ 可用 | `QQ_msg/.dsh-meow/memory.db`，群聊私聊共用 |
| **识图（收图）** | ✅ 可用 | 官方插件把图下载到 `~/.dsh-qqbot/media`，模型用 `read_image` 打开本地路径（`session-69924a19…` 实测两次） |
| **生图** | ✅ 可用（`image_generate`） | 火山方舟 Seedream（`dsh-qq-image`）；生图单独 120s 超时预算，超时归类 `timeout` |
| **语音（发）** | ✅ 可用（两步） | `qq_voice` 合成落盘 → `qqbot_send_file` → 插件按扩展名 `sendVoice()`。实测回执 `已发送 … → c2c:<openid>` |
| **语音（收）** | ✅ 可用（平台自带 ASR） | 插件读 `asr_refer_text`，模型看到 `[Voice message] <文本>` |
| 文件发送 | ✅ 可用 | `qqbot_send_file`（路径白名单） |
| 表情包（存/偷） | ✅ 可用（`sticker_manage`） | 图库在 `QQ_msg/stickers`；`collect` 取 `.dsh-qqbot/media` 最新图入库（自动扫描默认关） |
| 主动发言 | ⚠️ 受限 | 只能控「非 QQ 输入的回合」（`proactiveDelivery.externalTurns`）；平台对群主动消息有限制 |
| 群管理（禁言/踢人） | ⛔ 无 | 官方协议不提供 |
| 工具面收窄 | ✅ **22 项**（实测） | scoped 8 + 全局 14；全局其余由 whale `deny` 遮掉。见 [`03-reference/tool-surface.md`](../03-reference/tool-surface.md) |

> 证据形态逐条列在[架构说明 §10 已验证能力清单](./ARCHITECTURE.md)；能力取舍见 [ADR-014](../04-explanation/decisions/ADR-014-official-qqbot.md)。


## 10. 依赖与可卸载性

### 10.1 依赖方向

```
@tencent-connect/dsh-qqbot ──> config.preset = "qq"（字符串耦合）
dsh-qq-whale ──insert──> [dsh-qq-whale, preset-qq]
preset-qq ──> 官方包：persona / agent-instructions / time-context / tool-fs /
              compaction-basic / command-compact / tool-result-pruner /
              tool-ask-user / tool-todo / plugin-manager(tools) / plugin-market(tools)
dsh-qq-vault ──> 独立（读写 profile 配置、记忆库；不依赖 whale）
meow-memory  ──> 独立（工作区记忆库）
```

### 10.2 卸载矩阵

| 组件 | 挂载 | 卸载影响 | 残留 | 风险 |
|---|---|---|---|---|
| `@tencent-connect/dsh-qqbot` | ✅ active | **QQ 全停**：收不到也发不出，`qqbot_send_file` 消失 | deps、`- id: im-qqbot` 配置段（含 appSecret）、`QQ_msg` 会话 | 中 |
| `dsh-qq-whale` | ✅ active | **preset `qq` 一起消失** → `im-qqbot` 的 `preset: qq` 解析失败 → 每条消息报「内部错误」；工具收窄一并失效（恢复全量工具面） | deps、软链 | **高（静默）**，顺序见下 |
| `dsh-qq-vault` | ✅ active | 只是少一个设置页入口，主链路不受影响 | deps、软链 | 低 |
| `dsh-qq-voice` | ✅ active | 只是没了 TTS 合成；whale 白名单自动降级（`qq_voice` 缺省不报错） | deps、软链、`- id: dsh-qq-voice` 配置段 | 低 |
| ~~`@sputnikzaychik/dsh-qq-bot`~~ | ❌ 已彻底移除 | 已无此组件（旧栈只剩 git tag `napcat-final`） | 无 | — |

**卸载顺序（必须遵守）**：

| 顺序 | 动作 | 校验 |
|---|---|---|
| 1 | 把 `im-qqbot.preset` 改成 `standard`（或删掉该行） | `dump-config` exit 0 |
| 2 | 私聊发一句，确认**不装 whale 也能回话** | 有回复 |
| 3 | 卸 `dsh-qq-whale` | 无「内部错误」 |
| 4 | 需要的话再卸其它 | — |

反过来做（先卸 whale），每条 QQ 消息都会回「内部错误」——因为 `preset: qq` 解析不到。
`dsh-qq-voice` / `dsh-qq-vault` 可随时单独卸载，不影响主链路。

### 10.3 升级耦合

0.3 的兼容性预检读插件 manifest 的 `engines.dsh`（没有则读 `@deepseek-ai/dsh-*` peer 范围，均按 SemVer `includePrerelease` 判断）。
官方插件 `@tencent-connect/dsh-qqbot 0.5.6` 没有 `engines.dsh`，其 DSH peer 范围 `>=0.1.0-rc.6` 包含 `0.3.0-rc.3`；但它的 `dsh.compatibility.dshReleases` 只验证到 `0.2.0-rc.2`——升级前后都要跑一遍 §5.8（并注意下面这条启动时序问题）。

**2026-12-17 升级后实测**：

- DSH 实际升到 `0.3.0-rc.3`；自研六包 active。`verify:official` 15/15。
- **官方插件首启漏注册 `qqbot_send_file`**：0.5.5/0.5.6 都只 `inject ['agents']`，DSH 0.3 启动时 `tools` 晚于 `agents` 就绪时会静默跳过工具注册 → QQ 会话工具面 51 项（whale 0.20.0 因缺核心工具整轮跳过 restrict）。处理：重载 `@tencent-connect/dsh-qqbot`；whale 0.21.0 起缺项也照常收窄（只剩 21 项）。这是上游问题，每次重启后仍可能复现。
- **具名路由鉴权**：DSH 0.3 下 `webServer.register` 不写 `auth` 默认 `required`；无凭据访问 `/dsh-qq-vault/*` 实测 401，1Panel 代理令牌（`x-1panel-dsh-token`）或浏览器会话 Cookie 才能访问。`scripts/verify-live.mjs` 已支持代理令牌；真机 15/15。
- **第三方插件（非自研，不在本仓库维护，仅记录现状）**：`dshmarket 1.73.6`、`dsh-relay 0.5.0`、`dsh-workspace-gate 0.1.1` 被 0.3 兼容预检禁用；用户决定 **dshmarket 等成熟后再更新**（1.88.4 于 2026-12-17T07:00Z 发布，24h 保护期到 2026-12-18T07:00Z）。`dsh-cost-meter 1.9.119` 可用；`pnpm-workspace.yaml` 里重复的 `dsh-cost-meter` 排除规则已合并。
- 升级前：备份 `cordis.patch.yml`。用户明确「只更新自研插件」，第三方插件与官方插件均未在本次调整中改动代码。

**当前没有任何 node_modules 补丁。** 用户明确否决打补丁（「我不希望通过补丁去调整」），历史补丁已完整还原并从仓库删除。

---

## 11. 发布与上架（2026-11-14 起）

### 11.1 现在的地址

| 项 | 值 |
|---|---|
| 仓库 | `https://github.com/Quisperc/dsh-qq-instruction`（**公开**，clone 不需要令牌） |
| 插件市场索引 | `https://quisperc.github.io/dsh-qq-instruction/market/index.json` |
| 索引托管 | GitHub Pages（`main` 分支 `/` 根目录，legacy 自动构建；push 后自动发布，发现页自动更新） |
| 已收录版本 | `dsh-qq-whale 0.21.0` · `dsh-qq-share 0.1.4` · `dsh-qq-image 0.3.1` · `dsh-qq-voice 0.5.1` · `dsh-qq-vault 0.7.2`（`dsh-qq-core` 是库、不进索引） |
| 安装 spec 形状 | `git+https://github.com/Quisperc/dsh-qq-instruction.git#<commit>&path:/packages/<包名>` |

> 历史说明：仓库原先托管在私有 CNB（`cnb.cool/civer/…`，需令牌克隆）。**现在已不再需要连 CNB**，
> 文档与脚本里的地址都已换成 GitHub；若在旧记录里看到 CNB，那是迁移前的历史。

**双推送**：GitHub 是主源（市场与 Pages 都读它），CNB 是镜像。一条命令推两边：

```bash
GITHUB_TOKEN=... CNB_TOKEN=... npm run push:all          # 正常推送
GITHUB_TOKEN=... CNB_TOKEN=... npm run push:all -- --force   # 重写历史后
```

凭据只从环境变量读，**不写进 `.git/config`**——踩过的坑：`git push -u <带令牌的 URL>` 会把令牌明文写进
`branch.<name>.remote`，事后要手动改回。

### 11.1.1 许可布局（双许可，按内容划界）

| 内容 | 许可 | 文件 |
|---|---|---|
| 代码、脚本、配置、文档、索引 | **MIT**（纯原文，GitHub 能识别） | `LICENSE` |
| 人格形象与人格卡（`persona/whale.md`、preset 的 `persona.prefix`） | **CC BY-NC-SA 4.0** | `LICENSE-PERSONA` |

> `LICENSE` 必须是**纯 MIT 原文**：一旦在末尾追加任何说明文字，GitHub 的 license 识别会退化成
> `NOASSERTION`（本项目已踩过）。范围说明一律写进 `LICENSE-PERSONA` 与 README。

### 11.2 发一个新版本（三步，顺序不能换）

```bash
# 1) 改代码 + 升版本号 + 写 CHANGELOG，然后提交并推送
#    （索引里钉的是这一步的 commit，所以包必须先落地）
git add -A && git commit -m "feat(whale): ..." && git push origin main

# 2) 生成索引（校验不过会直接报错，不会写出坏索引）
node scripts/make-market-index.mjs --repo https://github.com/Quisperc/dsh-qq-instruction --write

# 3) 提交索引并推送，Pages 约 1 分钟后生效
git add market/index.json && git commit -m "chore(market): 索引 <版本>" && git push origin main
```

**为什么不能倒过来**：索引里每个版本都钉死一个 commit。先生成索引再提交包，索引指向的那个 commit 里还没有新代码，用户装下来是旧版。

**历史版本会保留**：生成器会读旧索引并把往期版本原样留着（同名版本以本次为准），所以发 0.15.0 之后 0.14.0 仍可安装——用户回滚时直接选旧版本。

### 11.3 仓库地址要是变了

```bash
node scripts/set-repo.mjs --repo https://github.com/<owner>/<repo> --write   # 改 6 个文件里的地址
node scripts/make-market-index.mjs --repo https://github.com/<owner>/<repo> --write
```

`set-repo` 只认占位符 `https://github.com/OWNER/REPO`；如果地址是从**别的真实地址**（例如旧 CNB 地址）迁过来的，它匹配不到，需要手改或先替换成占位符再跑。

### 11.4 上架官方目录

自托管索引只解决「自己/别人加索引就能装」，官方目录（DSH 自带市场源）需要另外提交。材料清单见
[`market/README.md`](../../market/README.md) §5；其中「公开仓库」一项已满足。

### 11.5 TTS 型号与端点（现行，`dsh-qq-voice 0.5.1`）

> `dsh-qq-voice` **只做合成**：文本 → WAV 落 `QQ_msg/voice-out/` → 返回路径，再由模型调 `qqbot_send_file` 发送（插件按扩展名调 `sendVoice()`）。
> 下面这些是它的选型与参数事实，**不是历史资料**，改音色/换平台时直接照此核对。

同一个 key、同一个账号，三种「qwen tts」行为完全不同——**400 `url error` 通常是端点与型号不匹配，不是 key 错**（key 错会先 401）：

| 型号 | 端点 | 结果 |
|---|---|---|
| `qwen3-tts-flash` | DashScope 原生 `api/v1/services/aigc/multimodal-generation/generation` | ✅ 200，返回 `output.audio.url`（WAV，需再下载） |
| `qwen-audio-3.1-tts-flash` / `-tts-plus` | 同上 | ❌ 400 `url error`——它们是**实时（WS）型号** |
| `qwen-audio-3.1-tts-*` | qianwenai `api/v1/services/audio/tts/SpeechSynthesizer` | ❌ 仍 `url error` |
| `qwen-audio-3.0-tts-flash` | qianwenai `api/v1/services/audio/tts/SpeechSynthesizer` | ✅ 可用，且**支持复刻音色** |

### 11.5.1 官方可调参数（全部交给模型自决）

平台文档（非实时 Qwen-Audio-TTS HTTP API）的全部合成参数，**已全部接进 `qq_voice` 工具**，模型每次调用自行决定；配置里只留兜底默认：

| 参数 | 工具参数 | 区间/默认 | 实测 |
|---|---|---|---|
| `input.rate`（语速） | `rate` | 0.5~2.0，默认 1.0 | ✅ 0.5→时长翻倍、2.0→减半 |
| `input.pitch`（音调） | `pitch` | 0.5~2.0，默认 1.0 | ⚠️ **0.5 会产出约 12 秒异常长音频**，建议 0.8~1.2 微调 |
| `input.volume`（音量） | `volume` | 0~100，默认 50 | ✅ 接受，但时长不变（未见响度验证手段） |
| `input.seed` | `seed` | 整数 | ✅ 换 seed 换语气 |
| `input.instruction` | `style` | 自然语言 | ✅ 控制情感/语气 |
| `input.voice` | `voice` | 音色 id 或目录内名字 | ✅ 目录外的值会被拒绝并列出可选项 |
| `input.format` / `sample_rate` | 配置项 | wav / 24000 | ✅ |

**越界不报错**：插件夹到边界并在返回的 `notes` 里说明（服务端对 `rate=3.0` 会直接 400 引擎错，所以夹取是必须的）。

**为什么参数放工具描述而不是系统提示**：工具 schema 每轮随请求下发（零额外上下文），且模型决定「要不要调、怎么调」时看的就是 schema；而 `persona.prefix` 承载的是人设卡（4497 字），塞参数说明会污染人格。

**复刻音色**（系统音色只有 `qwen3-tts-flash` 那类支持，且它不支持复刻）：

```text
① POST /api/v1/services/audio/tts/customization
   {"model":"voice-enrollment","input":{"action":"create_voice","target_model":"qwen-audio-3.0-tts-flash",
    "prefix":"<≤10位字母数字>","audio":"data:audio/wav;base64,…","language_hints":["zh"]}}
   → voice_id：qwen-audio-3.0-tts-flash-<prefix>-<hash>

② POST /api/v1/services/audio/tts/SpeechSynthesizer
   {"model":"qwen-audio-3.0-tts-flash",
    "input":{"text":"…","voice":"<voice_id>","format":"wav","sample_rate":24000,"seed":2024}}
```

> **`seed` 在 `input` 里**，不在 `parameters` 里。已创建音色 `longlinx`：
> `qwen-audio-3.0-tts-flash-longlinx-efc30de04468458684cda530c7863e63`（用 `samples/龙灵安希-样本.wav` 复刻）。
> 插件侧用 `requestTemplate` 覆盖请求体即可，不用改代码。

**计费状态（用户侧，非代码）**：2026-11-15 实测 `maas.qianwenaiapi.com` 对所有模型（含普通 chat）返回
`403 AccessDenied.Unpurchased`；DashScope `qwen3-tts-flash` 曾由 200 转 `400 Arrearage`。用 TTS 前先确认账户可用。

### 重建 QQ 会话（必须用脚本）

```bash
node scripts/rebuild-qq-session.mjs --list          # 看现状与失效映射
node scripts/rebuild-qq-session.mjs --all           # 全部重建（先备份）
node scripts/rebuild-qq-session.mjs --session <id>  # 只重建一个
```

**为什么不能手工删**：删目录后必须同时清三处引用，漏任何一处都会炸——

| 引用 | 漏掉的后果 |
|---|---|
| `~/.dsh-qqbot/model-prefs.json` 的 `sessionIds` | 下一条消息 `ENOENT … session.v4.jsonl.zstd`，本轮异常结束（2026-12-06 踩过） |
| `storages/workspace.json` 的 `sessionIds` | 工作区里留幽灵会话 |
| `storages/session_projcache/sessions/<id>.json` | 投影缓存指向已删会话 |

重建后重载一次 `@tencent-connect/dsh-qqbot`（让插件内存态重新读 prefs），再在 QQ 发消息即新建会话。
