# ADR-016：给 QQ 会话开启联网工具（web_search / web_fetch）

- 状态：已落地
- 日期：2026-12-02
- 修订：[ADR-010](./ADR-010-restricted-preset-for-qq.md) 中「显式裁掉联网」的结论

## 背景

ADR-010 在建立受限 preset `qq` 时，把联网（`tool-web`）连同 shell、文件搜索、后台任务、子 agent 一起**显式裁掉**。当时的判断是：QQ 场景只需要闲聊，联网既增加成本也增加不确定性。

2026-12-02 用户提出：**「开启联网功能，不然每次玩梗鱼都不会」**——群友说的梗、热点、新番，鱼接不住，只能干巴巴地回「不知道」。这是真实的功能缺口，不是「也许有用」。

## 决策

在 whale 的 preset `qq` 里加回 `@deepseek-ai/dsh-tool-web` 一行：

```yaml
- id: tool-web
  name: '@deepseek-ai/dsh-tool-web'
  config:
    fetch: true
    searchTimeoutMs: 60000
```

`web_search` 与 `web_fetch` **由 preset 注册在 agent scope（scoped）**，因此：

- **不需要**、也**不能**写进 whale 的 `allowTools`（那个白名单只管全局工具，见 ADR-015）；
- 工具面从 16 项变为 **18 项**；
- `verify:official` 的「工具面已收窄」断言不受影响（它检查的是有没有暴露 terminal/gh 这类重型工具）。

## 为什么不给「生图 / 表情包 / 主动推送」

用户只要求联网。生图、表情包收集属于旧 OneBot 插件的能力，官方协议下没有对应实现；主动推送在本版本插件里根本不存在（见 `03-reference/qqbot-config.md` §9）。

## 代价与风险

| 项 | 说明 |
|---|---|
| 成本 | 每次联网是一次外部搜索/抓取，token 与延迟都会增加；模型自己决定要不要查 |
| 时效 | 搜索结果可能包含错误或过时信息，豆包/搜索引擎的锅不算鱼的 |
| 安全 | `web_fetch` 会把外部页面内容喂给模型，属于**不可信输入**（已在 preset 注释里提醒，不额外建护栏） |

## 生效方式（重要）

DSH 的 preset 是**会话创建时锁定的**：已存在的 QQ 会话（私聊/群聊）不会自动获得新工具。必须让会话重建——本项目采用「备份后删会话目录，等下一条消息重建」的方式（见 OPERATIONS 的会话重置流程）。重建后 `request/header` 里的工具数应为 18。

## 如何验证

```bash
npm run verify:official          # 工具面仍需「含核心 + 未暴露重型工具」
# 手动看最新会话：
#   request/header 的 tools 里应有 web_search / web_fetch
```

或在 QQ 里发一句「你知道 XXX 这个梗吗」，看鱼是否调用 `web_search`。
