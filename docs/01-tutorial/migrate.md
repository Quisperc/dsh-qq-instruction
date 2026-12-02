# 迁移：换机器、换宿主、换协议

> 本页讲「把一整套跑着的环境搬到另一台机器」。
> **协议迁移**（NapCat/OneBot → 官方 QQ Bot）已经做完，历史见 [ADR-014](../04-explanation/decisions/ADR-014-official-qqbot.md)，不需要你自己再做一遍。

## 1. 要搬的四样东西

| # | 东西 | 位置 | 丢了会怎样 |
|---|---|---|---|
| 1 | profile 配置 | `$DSH_HOME/profiles/web/cordis.patch.yml`（600） | 机器人连不上、preset 丢失 |
| 2 | 人格卡 | 在 whale 的 preset（`persona.prefix`），源文件 `persona/whale.md` | 性格丢了，只剩通用助手腔 |
| 3 | 记忆库 | `…/QQ_msg/.dsh-meow/memory.db` | 忘掉你们聊过的一切 |
| 4 | 会话日志 | `$DSH_HOME/sessions/--…QQ_msg--/` | 历史对话看不到（可选搬） |

> ⚠️ 只复制 `persona/whale.md` **不算备份人格**：生效值是 preset 里的 `persona.prefix`。用 vault 导出最稳。

## 2. 标准流程

```bash
# ① 旧机：导出（配置 + 人格 + 记忆，逐项可选）
node scripts/export-config.mjs --out /tmp/qqbot-backup.tar.gz

# ② 新机：装 DSH → 装四个插件（见 installation.md）

# ③ 新机：导入（会自动先备份现有配置）
node scripts/import-config.mjs --in /tmp/qqbot-backup.tar.gz

# ④ 重启宿主，验证
dsh --profile web --dump-config     # 期望 exit 0、零警告
```

也可以走 GUI：插件 → QQBot 备份 → 勾选项目 → 导出/导入。

## 3. 导入前后必须检查

| 时机 | 检查 | 为什么 |
|---|---|---|
| 导入前 | 新机 DSH 主次版本与旧机一致（如都是 `0.2.x`） | 跨大版本配置结构可能变 |
| 导入前 | 自动备份已生成（vault 会做） | 覆盖错了还能退 |
| 导入后 | `appId` / `appSecret` 形状正常（数字 / 随机串） | 这是最常见的「连不上」原因 |
| 导入后 | `preset: qq` 且 whale 已装 | 否则会话创建失败 |
| 导入后 | `sendFile.extraRoots` 含 `voice-out` | 否则语音发不出去 |
| 首条消息 | 会话日志 `agentPreset: "qq"`、工具数 16 | 证明 preset 与收窄都生效 |

## 4. 只换 QQ 机器人（不换机器）

换 AppID/Secret 的场景（比如机器人被限流重建）：

1. q.qq.com 新建机器人 → 拿新 AppID/Secret；
2. 改 profile 里 `im-qqbot.appId` / `appSecret`；
3. 重载 `im-qqbot`；
4. **旧机器人的会话映射不会自动迁移**——新机器人对同一用户会有新 OpenID，等于重新认识。想保留记忆就继续用同一个 `cwd`（记忆库是工作区级的）。

## 5. 回滚

| 回滚到 | 怎么做 |
|---|---|
| 上一个可用配置 | vault 导入时生成的自动备份，或 `backups/profile-*` |
| 官方协议之前的旧栈 | `git checkout napcat-final` + 还原 `backups/profile-before-official-*`（**仅作考古**：那条链路已死，需要自建 NapCat，见 ADR-014） |

## 6. 参考

- 操作细节：[运维手册](../05-handover/OPERATIONS.md)
- 结构：[架构说明](../05-handover/ARCHITECTURE.md)
- 首次安装：[安装](./installation.md)
