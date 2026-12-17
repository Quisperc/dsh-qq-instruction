# 语音（qq_voice）参考

> 本页保留旧链接。旧的 TTS 参数文档已随 OneBot 时期内容移除；现行行为以以下为准：

- 配置字段与默认值：[`qqbot-config.md`](./qqbot-config.md) 的 `dsh-qq-voice` 段
- 插件实现与参数说明：[`packages/dsh-qq-voice/README.md`](../../packages/dsh-qq-voice/README.md)
- 工具分工：`qq_voice` 只合成并落盘；发送由官方 `qqbot_send_file` 完成
