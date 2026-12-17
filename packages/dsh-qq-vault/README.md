# dsh-qq-vault

在 DSH 设置页**按配置项**导出/导入 QQBot 的配置、人设与记忆：导哪项、导给谁，全部由你逐项勾选；导入前逐项对比，只应用你确认的那些——没勾的项与注释一字不改。

> 版本 **0.5.0** · 86 项测试（**80 通过 + 6 项真机检查默认 skip**）· 仓库真机自检 15 项（`node scripts/verify-live.mjs`）
>
> **两条不能忘的平台事实**（0.2.0 踩过）：
> 1. HTTP 层**只放行 `GET`/`HEAD`**，非 GET 在路由匹配前就 405 → 所有端点只能是 GET + query；
> 2. `apply` 里用到的服务必须在 `inject` 声明，否则 `apply` 早于服务就绪、`ctx.get('webServer')` 得 undefined，
>    **一条路由都不会注册**（表现为 404，而不是 405）。

---

## 一、它能做什么

| 动作 | 说明 | 默认 |
|---|---|---|
| 预览导出 | 列出将打包的文件、大小、敏感项警告 | 只读 |
| 导出 tar.gz | 生成到 `$DSH_HOME/backups/qqbot-vault/qqbot-vault-<时间戳>.tar.gz`，直接下载 | 只在点按钮时写 |
| 列出备份包 | 把备份目录里的包列进下拉框（含大小、时间） | 只读 |
| **上传备份包** | 选本地文件 → POST 到 `/api/dsh-qq-vault/upload` → 自动填入路径 | 只在选文件时写 |
| 预览导入 | 选/填包路径 → 完整性校验 → 版本闸 → 列出将改动的条目，并发一次性确认码 | 只读 |
| 确认导入 | 凭确认码写入：先备份配置与记忆库，再整段替换配置、恢复记忆、**写回人格** | 必须勾选确认 + 确认码有效 |
| 清理旧备份 | 只看 / 真删，只删本插件产出的包，保留最近 10 个 | dry-run |

可勾选的内容按**来源分组**（**默认全不选**）。配置类分组里的每一项 = 该插件 `config:` 下的
**一级键，或映射型一级键下的二级键**（点号路径），按本机实际配置动态发现——插件加新键会自动出现：

| 分组 | 内容 | 敏感 |
|---|---|---|
| `im-qqbot.*` | 官方 QQ Bot 通道：`appId`/`appSecret`、`preset`、`cwd`、`access.{c2cMode,c2cAllow,groupMode,groupAllow}`、`media.*`、`vision.*`、`sendFile.*` 等 | ⚠ `appSecret`（密钥）、`appId` |
| `whale.*` | 工具面与 preset 开关：`enabled` / `mode` / `allowTools` | — |
| `voice.*` | 语音合成：TTS 端点/型号/音色、`apiKey`、`outDir`、`keepFiles`、节流与默认参数、`requestTemplate` | ⚠ `voice.apiKey` |
| `persona.source` | 人格卡源文件 `persona/whale.md`（whale preset 的编辑真源） | ⚠ 是 |
| `memory.db` | `QQ_msg/.dsh-meow/memory.db` | ⚠ 是（含他人聊天内容） |

**一级键 vs 二级键**：`access`、`sendFile`、`media`、`vision` 是映射型一级键，
备份时拆成二级项（`im-qqbot.access.c2cMode`、`im-qqbot.sendFile.extraRoots`…），
这样才能「只搬一条准入规则」而不是整段覆盖。列表值（如 `extraRoots` 的路径数组）整体算一项。

> 某个条目段不存在时（插件没装），对应分组会显示 `present:false` 且 0 项，
> 不会报错——这样你能一眼看出「这台机器没有那部分配置可备份」。

**`sessions`（会话历史）不实现**：会话日志是 DSH 私有格式（zstd JSONL + 投影缓存），跨机器恢复会连带
preset 锁与工作区账本一起搬，风险高于收益。UI 上渲染为**禁用行并写明原因**（`capabilities` 里 `supported:false`）。

---

### 1.1 一次真实用法

**换机器 / 备份**（最常见的用法）：

1. 旧机：**设置 → 插件 → 已安装 → QQBot 备份** → 勾选「配置（含 token）」「人格卡」「记忆库」→ 点「导出」→ 浏览器直接下载 `qqbot-vault-<时间戳>.tar.gz`；
2. 把包传到新机（或本机先上传到 `$DSH_HOME/backups/qqbot-vault/`）；
3. 新机同一张卡片 → 选包 → 点「预览差异」→ 看到**逐项**的「未变 / 将替换 / 将新增」→ 只勾你要的那几项 → 点「执行导入」（凭一次性确认码）。

关键点：**没勾的配置项与注释一字不改**。只想同步准入，就只勾 `im-qqbot.access.c2cMode`；
要换机器人，至少勾 `im-qqbot.appId` + `im-qqbot.appSecret`（密钥）与 `im-qqbot.preset`；
要把语音一起搬走，再勾 `voice.apiKey` / `voice.ttsVoice` / `voice.ttsModel`，否则新机器上语音会因缺 key 或音色 id 而报错。

### 1.2 设置页长什么样

```text
┌─ QQBot 备份 ────────────────────────────────────────────────┐
│ 备份目录  /data/dsh/backups/qqbot-vault                     │
│                                                             │
│ ▼ 导出（默认全不选）                                        │
│   [ ] im-qqbot.appSecret  机器人密钥   ⚠ 敏感          33 B  │
│   [x] im-qqbot.access.c2cMode  私聊准入                 6 B  │
│   [ ] im-qqbot.sendFile.extraRoots  发送白名单         64 B  │
│   [ ] whale.mode        工具面强度                     11 B  │
│   [ ] memory.db         记忆库        ⚠ 含聊天内容  100 KB  │
│                        [ 预览将导出什么 ]  [ 导出 tar.gz ]  │
│                                                             │
│ ▼ 导入（先预览，再确认）                                    │
│   包：[ qqbot-vault-20261114-071002.tar.gz ▾ ] 或上传[选择] │
│   ┌───────────────────────────────────────────────────────┐ │
│   │ 项              动作     当前    包内     勾选        │ │
│   │ im-qqbot.access.c2cMode  将替换   6   11  [x] 展开对比 │ │
│   │ im-qqbot.appSecret       未变    33   33  [ ]           │ │
│   └───────────────────────────────────────────────────────┘ │
│   确认码：a1b2c3d4（5 分钟内有效，一次性）                  │
│                                   [ 应用选中项（1 项） ]    │
└─────────────────────────────────────────────────────────────┘
```


> 插件管理面板里的详情页用 `docs/DETAIL.md`（中文为 `docs/DETAIL.zh.md`），只有一张特性图 `docs/preview.svg`；完整说明仍以本 README 为准。

## 二、安装（三条路径，选一条）

本包与 `dsh-qq-whale` **互相独立**：只做备份的话，装本包就够了。

### 路径 A：插件市场（推荐，能收到更新）

1. 设置 → 插件 → **发现** → 右上角索引菜单 → 「管理索引来源」→ 添加索引 URL：
   `https://quisperc.github.io/dsh-qq-instruction/market/index.json`
   （索引由本仓库自己托管，生成与托管方式见 [`market/README.md`](../../market/README.md)）
2. 搜索 `dsh-qq-vault` → 安装 → 回到插件页**启用**。
3. 侧栏插件 → dsh-qq-vault → 配置区，勾选数据项 → 导出。

### 路径 B：GitHub 直装（不经过市场）

```bash
dsh plugin --profile web add 'git+https://github.com/Quisperc/dsh-qq-instruction.git#<40位commit>&path:/packages/dsh-qq-vault'
```

`#<commit>` 要完整 40 位小写 hex，`&path:/packages/dsh-qq-vault` 不能省。

### 路径 C：本地开发（软链，改代码即生效）

`scripts/install-whale.mjs` 只认 whale 包名，装不了本包；照下面三步手工做：

```bash
PROFILE="${DSH_HOME:-/data/dsh}/profiles/web"
PKG=/data/dsh/home/QQBotV2/dsh-qq-instruction/packages/dsh-qq-vault

# 1) 软链
ln -sfn "$PKG" "$PROFILE/node_modules/dsh-qq-vault"

# 2) profile package.json 里登记两处（缺一不可）
#    - dependencies："dsh-qq-vault": "file:/abs/path/packages/dsh-qq-vault"
#      （只加 bundles 的话插件页「已安装」看不到：listBundles 只认 dependencies）
#    - dsh.profile.bundles：追加 "dsh-qq-vault"
```

然后重启 DSH 或 `plugin_manager set_bundle` 关→开。装好后：**侧栏插件 → dsh-qq-vault → 配置区**。

> ⚠️ 不要在这个 profile 里跑 `pnpm install/remove`：`node_modules/@deepseek-ai/*` 是手工软链到宿主安装目录的，
> pnpm 会把它们当多余包删掉，DSH 就起不来了（见 `docs/05-handover/CONVENTIONS.md`）。

---

## 三、端点表

前缀 `/dsh-qq-vault`（GET 部分）。唯一的 POST 是上传，单独列在后面。

| 方法 | 路径 | 参数 | 作用 |
|---|---|---|---|
| GET | `/capabilities` | — | `granular:true`、`itemsEndpoint`、分组、未实现项（`supported:false`）、`effective`、`backupDir`、`upload`、`tokenTtlSeconds` |
| GET | `/items` | — | **本机可导出的全部配置项**（`id`/`group`/`label`/`kind`/`sensitive`/`present`/`bytes`）；配置项是动态发现的 |
| GET | `/list-bundles` | — | 备份目录里本插件的包（`name`/`path`/`bytes`/`mtime`，倒序） |
| GET | `/cleanup` | `keep=10` `maxAgeDays=` `write=1` | dry-run 或真删；只删本插件命名模式 |
| GET | `/plan` | `items=a,b,c` | 只统计勾选项的清单/大小/警告（**只读**；空=全部） |
| GET | `/export` | `items=a,b,c` | 按项生成 tar.gz 并**流式下载**（`Content-Disposition: attachment`） |
| GET | `/preview-import` | `path=<文件名或绝对路径>` `force=1` | 完整性 + 版本闸 + **逐项**差异（`action`/`changed`/`current`/`incoming`）；成功返回 `token` |
| GET | `/import` | `path=...&items=a,b,c&write=1&token=...` | 只应用 `items` 里那些项；逐项执行，返回 `applied[]`/`failed[]` |
| **POST** | **`/api/dsh-qq-vault/upload`** | body=原始字节，`content-type: application/octet-stream` | 上传备份包到 `<backupDir>/uploads/`，返回 `{uploadId, path, bytes}` |

### 为什么不用 YAML 库改配置（重要）

- `yaml`（eemeli，能保注释）只存在于 DSH 自己的 `node_modules` 里，插件运行时**解析不到**；
- `js-yaml` 会把整份文档重新序列化：注释全丢、行宽与引号风格全变。
  用户配置里那些「为什么这么写」的注释是资产，不能因为导入一次备份就没了。

所以走**行扫描**（`lib/items.js`，复用 `lib/persona.js` 的思路）：
按缩进与键名定位 `config:` 下的**一级子键**，整块替换或插入，其余字节原样保留。
配置项**动态发现**，不硬编码清单——qq-bot 0.14 新增的 `reply.bubbleGapMinMs`、`sticker.*`
不用改代码就会出现在 `/items` 里；`dsh-qq-voice` 这种新插件的段（`voice.*`）也一样，
只在 `lib/constants.js` 的条目表里登记一行即可。

写入还有一道**写后自检**：写完立刻把该项读回来，与预期块逐字比对；
不一致（例如手工改包导致缩进坏了）就判该项失败并跳过，绝不把坏 YAML 落进配置。

### 一次性确认码怎么绑（0.5.0 起）

确认码绑定「**路径 + 预览时的 item 集合**」：

- 换包 → `token-mismatch`；
- 要应用一个**没预览过**的项 → 拒绝（不许"预览 3 项、实际写第 4 项"）；
- 应用**子集** → 允许（比预览更少永远更安全，也符合"只勾我要的"）。

### 为什么 GET 与 POST 挂在两套路由上（别再改回去）

```
dsh-host-webserver/lib/index.js:428   if (request.method !== "GET" && request.method !== "HEAD") → 405
dsh-host-webserver/lib/index.js:244   const RESOURCE_METHODS = "GET, HEAD";
```

**webServer 的具名路由**在匹配之前就把非 GET/HEAD 挡成 405，所以那 7 条只能是 GET。

**上传只能挂在 Connection 的 exact 路由表**：它明确支持 POST 与流式 body
（`dsh-client-connection/lib/types/rpc.d.ts:119` 的 `ConnectionFetchRoute`：`path` 是「`/api` 下的绝对路径」、
`methods` 可含 `POST`、`requestBody` 可 `streaming`）。官方 `dsh-client-file-upload` 的
`/api/session/uploadFileBinary` 就是同一写法——那条路由要 `sessionId` 是因为它把回执绑到某个 Agent 的
scope；我们只是把字节落到备份目录，属于部署级操作，用 owner Peer 鉴权就够，**不需要 sessionId**。

上传 handler 有三道校验，缺一不可：

1. 必须是 `POST`；
2. `content-type` 必须是 `application/octet-stream`（避免表单/JSON 混进来）；
3. gzip 魔数必须是 `1f 8b`（否则拒绝并**删掉半截文件**），另有 64MB 上限与 0600 权限。

### 人格：独立一项（persona.source），不再是配置项

换官方 QQ Bot 协议后，人设卡由 `dsh-qq-whale` 的 preset 承载（`persona.prefix`，
进系统提示、每轮都在）。编辑真源是仓库里的 `persona/whale.md`，所以备份里它是
**独立的一项 `persona.source`（kind=file）**：

- 导出：整文件复制进包（`persona/whale.md`）；
- 导入：写回仓库那份文件，覆盖前留 `.bak-vault-<时间戳>`，**不碰 profile**。

要让新机器上的人格真正生效，还需要 `dsh-qq-whale` 在场（preset 由它提供）——
备份不负责搬插件，只负责搬内容。

### 导入的前置条件

1. 备份包已放在服务器上。两条路：
   - **直接上传**（推荐）：设置页选本地文件 → 自动 POST 到上表那条路由 → 自动填入路径；
   - 或放到 `$DSH_HOME/backups/qqbot-vault/`（设置页会列出来点选），或填任意绝对路径。
2. 先在页面上「预览」：做完整性校验与版本闸，并发放一次性确认码。
3. 勾选「我确认写入」→ 执行。写入前会自动把现有配置/记忆库改名备份成 `.bak-vault-<时间戳>`。

### 一次性确认码

- `preview-import` 成功时发放 `token`（UUID），存在**内存 Map**：**5 分钟过期、只能用一次、与目标路径绑定**；
- `import` 必须带同一个 `token`；失败原因分开报告：`token-missing` / `token-invalid` / `token-expired` /
  `token-used` / `token-mismatch`；
- **路径不匹配时不消费** token（把路径改回来还能继续用）；
- 进程重启即失效——导入本就该有人在场，这是有意的设计。

### 完整性校验

导出时 `manifest.json` 记录每个文件的 `sha256`。导入预览会重新计算并比对：

- 一致 → `integrity: { ok:true, checked:N }`，显示 ✅；
- 缺失/不一致 → `ok:false` 且 `blocked:true`，**导入被拒**（包多半在传输中损坏）；
- 确认无误可用 `force=1` 强制，但结果仍会如实显示 `ok:false`；
- 旧版本包（manifest 没有 `sha256`）只提示、不拦。

### 结构化错误

所有失败响应：`{ ok:false, code, message, error }`（`error` 与 `message` 同值，兼容 0.2.0 客户端）。

| code | 含义 |
|---|---|
| `bad-request` | 参数不对（缺 path、导出无可导出项等） |
| `not-found` | 找不到文件 |
| `bad-bundle` | 不是本插件的包 / 解包失败 |
| `version-mismatch` | DSH 主次版本不同，需要 force |
| `integrity-failed` | 完整性校验失败 |
| `nothing-to-import` | 没有要应用的项（没勾任何项，或所选项目与目标完全一致） |
| `token-*` | 确认码的四种失败 |
| `write-required` | 没带 `write=1` |

### 鉴权

鉴权分两层，取决于宿主版本：

- **DSH 0.3 起**：`webServer.register()` 省略 `auth` 默认 `required`，具名路由也先过宿主鉴权
  （实测无凭据访问 `/dsh-qq-vault/*` 返回 401，而不是 404）。1Panel 部署用 `x-1panel-dsh-token`
  代理令牌放行，浏览器用登录 Cookie。`connection.browserAuth` API 在 0.3 中已不存在，
  插件的 `browserAuthOf()` 拿不到时只做同源校验并告警一次，授权交由宿主兜底。
- **DSH 0.2 时代**：具名路由在 `/api` 鉴权层之前被处理，所以插件自带两道闸：
  1. 同源校验（`Origin`/`Referer` 与 `Host` 必须一致）；
  2. `connection.browserAuth.isAuthenticated(req, secure)`（请求期惰性取，`inject` 不声明 `connection`）。

无论哪层，插件都保留同源校验；`/api` 的上传路由走 Connection 的 owner Peer 鉴权。

### 启动自检与启动清理

注册完路由后：取 `webServer.getOrigin()` 发一次 `GET /capabilities`，把状态码写进日志
（DSH 0.3 下 `401` 属正常：自检无会话凭据，说明路由已挂上；`404` 才是"没注册"）。

同时清理备份目录里超过 7 天的包（只认 `qqbot-vault-*.tar.gz`，永远保留最新一个）。

---

## 四、Client 半

`lib/client/vault.js`，遵守 DSH 客户端模块契约：

```js
window.__ModuleLoader__.load({ id: 'dsh-qq-vault', factory: (require) => module.exports })
```

- `id` 必须等于 npm 包名（否则 `loaded without registering ...`，本插件客户端整块失败）；
- 只有 `react` 是外部依赖；
- 注册与渲染各包一层 try/catch：注册失败就什么也不挂，渲染异常只显示一行提示，
  **绝不让 React 树崩**（compose 失败会放大成全站白屏）；
- 数据走 `fetch('/dsh-qq-vault/*')`，GET + query，`credentials: 'same-origin'`；
- 「导出」用 `<a download>` 直连 `/export?...`（浏览器带登录 Cookie，能过宿主鉴权）；
- 「上传」用 `fetch('/api/dsh-qq-vault/upload', {method:'POST', body: File})`，
  `content-type: application/octet-stream`；成功后把返回的绝对路径填进输入框；
  **只有 `capabilities.upload.supported === true` 才渲染这个控件**，
  否则显示「此部署不支持直接上传，请把包放到服务器再用列表选择」——不假装支持；
- 「导入」两步：选择/填写/上传路径 → 预览（显示版本、完整性、changes、warnings）→ 勾选确认 → 执行；
- 「清理」两步：先 dry-run 看清单 → 勾选确认 → 真删。

---

## 五、测试

```bash
cd packages/dsh-qq-vault
node --test test/*.mjs      # 86 项（80 通过 + 6 项 live 默认 skip）
```

| 文件 | 项数 | 覆盖 |
|---|---|---|
| `bundle.test.mjs` | 17 | 段定位、**块定位（一级键边界/嵌套同名键/块标量）**、动态发现、plan 只算不写、写回只动一项 |
| `granular.test.mjs` | 7 | **逐项核心验收**：导出 3 项只报 3 项、只应用 1 项其余逐字不变、0.14 新键自动发现、缺段 create、未勾项绝不写 |
| `routes.test.mjs` | 13 | 8 条 GET 路由、鉴权、405 护栏、export 头与魔数、token 全路径、全链路导入 |
| `roundtrip.test.mjs` | 6 | 导出→预览→只应用其中一项、只应用 memory 时配置零改动、幂等 |
| `persona-backup.test.mjs` | 5 | **人格项带的是配置里的生效文本**、源文件独立成项、只导入人格时传输配置不变、旧格式包被拒 |
| `upload.test.mjs` | 6 | 上传成功落盘/0600、方法闸、类型闸、空文件、非 gzip 无残留、声明超限 |
| `handler-methods.test.mjs` | 7 | 静态护栏：webServer 路由只许 GET、唯一 POST 必须挂 connection 且有三道校验、`ctx.effect` 注销、客户端逐项交互 |
| `v030.test.mjs` | 12 | 完整性（正常/篡改/缺文件/旧包）、list-bundles、cleanup、token 五种失败、错误码、启动清理 |
| `live.mjs` | 6（默认 skip） | 真机检查：capabilities 新字段、8 条路由、cleanup dry-run、export gzip、405、无 token 导入 |

测试全程只碰 `/tmp` 下的合成目录，**没有读写任何真实配置或记忆库**。

> **先决条件**：本包不锁依赖，运行时依赖由宿主 DSH 提供（`@deepseek-ai/*` 未发布到公开 npm）。
> 在干净克隆里跑测试前，先在本目录建软链指向宿主依赖：
> ```bash
> ln -s /path/to/dsh/profiles/web/node_modules node_modules
> ```
> 直接 `npm install` 装不到 `@deepseek-ai/schemastery` 这类包，会报 `MODULE_NOT_FOUND`。

真机自检（对运行中的服务）：

```bash
node scripts/verify-live.mjs          # 15 项，只读、不发消息
node scripts/verify-live.mjs --json   # 机器可读
VAULT_LIVE=1 node --test test/live.mjs  # 6 项（需重启后跑，见下）
```

## 六、未验证项（如实列出）

| 项 | 状态 | 说明 |
|---|---|---|
| 真实浏览器里点击上传、大文件、网络中断 | ❌ 未验证 | handler 有单测，浏览器端只做了静态契约测试 |
| `connection.fetch.register` 在真实宿主上是否接受本路径 | ⚠️ 待真机 | 路径规则是「`/api` 下绝对路径」，与官方 file-upload 一致 |
| DSH 0.3 宿主鉴权 | ✅ 真机 | 无凭据 401；带 1Panel 代理令牌 `verify-live` 15/15、本包 live 6/6；浏览器 Cookie 路径由宿主负责，未单独抓包 |
| `plugins.bundle.config` slot 的渲染位置 | ⚠️ 未验证 | keyed slot 的实际落点由 DSH 决定 |
| 真实 WAL 库的 `VACUUM INTO` | ⚠️ 未验证 | 测试走的是 raw-copy 回退分支 |
| 过期确认码在浏览器里的文案 | ✅ 有单测 | 错误码区分 expired/used/mismatch/invalid |

## 七、已知限制

- 具名路由**只能 GET**；浏览器上传走单独的 `/api` POST 路由，且只在 `capabilities.upload.supported === true` 时渲染（本机为 true；真实浏览器上传交互未验证）。
- 只碰三个插件段；导入只写 profile 的 `cordis.patch.yml`、记忆库、人格真源，且必须显式确认 + 有效 token。
- 记忆库导入是**改名为 `.bak-vault-<ts>`** 而非删除；回滚把备份改回原名即可。
- 版本闸按**主次版本**比较（`0.2.2-rc.3 → 0.2`），跨版本需 `force=1`。
- `cleanup` 只删本插件命名模式、只在本插件备份目录内、永远保留最新一个、`keep` 最小为 1。
- 启动自检请求没有会话凭据，`401` 是正常的。

---

## 八、回滚

| 场景 | 动作 |
|---|---|
| 导入后配置不对 | `cp cordis.patch.yml.bak-vault-<ts> cordis.patch.yml`，再 `set_bundle` 关→开 |
| 导入后记忆库不对 | `mv memory.db.bak-vault-<ts> memory.db`（连带 `-wal`/`-shm` 一起恢复） |
| 想撤销整个插件 | 从 `dependencies` 与 `dsh.profile.bundles` 移除 `dsh-qq-vault`、删软链、重启 |
| 误删了备份包 | 本插件只删 `qqbot-vault-*.tar.gz`，且保留最新一个；其它文件它从不碰 |

---

## 九、依赖与测试

**依赖从哪来**：本插件**零运行时依赖**（只用 Node 内置模块）。测试需要 `node --test`（Node ≥ 22.6）。
本仓库**故意不提交 `package-lock.json`**：开发机的 `node_modules` 是指向宿主 DSH profile 的软链，
据它生成的 lock 只反映本机路径，换台机器 `npm ci` 必然失败。

```bash
npm test                                  # node --test test/*.mjs（75 项，live 默认 skip）
VAULT_LIVE=1 node --test test/live.mjs    # 真机 6 项（需要 127.0.0.1:3080 在跑）
```

> 早期版本曾配套 `scripts/export-config.mjs` / `import-config.mjs`（命令行版）；
> 那两个脚本已删除 —— 功能由本插件覆盖，且这里多了完整性校验、一次性确认码与清理。
