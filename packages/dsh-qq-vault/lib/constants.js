/**
 * 共享常量 —— 单独一个文件是为了避免 `items.js` 与 `bundle.js` 互相 import 形成环。
 *
 * 2026-12-02：按官方 QQ Bot 协议整体重写为三个插件段（im-qqbot / dsh-qq-whale / dsh-qq-voice）。
 * 用户明确：不考虑兼容旧版，旧协议专有的键一律删除，不做迁移逻辑。
 */

/** 会写进包里的条目 id（YAML 顶格写法）。 */
export const ENTRY = {
  imQqbot: '- id: im-qqbot',
  whale: '- id: dsh-qq-whale',
  voice: '- id: dsh-qq-voice',
};

export const ENTRY_IDS = [ENTRY.imQqbot, ENTRY.whale, ENTRY.voice];

/**
 * item id 前缀 → 条目 id。
 *
 * 前缀就是 item id 的第一段（`im-qqbot.appId` → `im-qqbot`）。
 * 前缀里**不能含点号**，否则 item id 会在错误的位置被切开。
 */
export const GROUP_ENTRY = {
  'im-qqbot': ENTRY.imQqbot,
  whale: ENTRY.whale,
  voice: ENTRY.voice,
};

/**
 * 条目 id → item id 前缀。
 *
 * 这里只给「前缀」，UI 上的分组名另有 label（见 ENTRY_LABEL）。
 */
export const ENTRY_GROUP = {
  [ENTRY.imQqbot]: 'im-qqbot',
  [ENTRY.whale]: 'whale',
  [ENTRY.voice]: 'voice',
};

/** 分组在 UI 上的显示名（`group` 字段仍然是短前缀）。 */
export const ENTRY_LABEL = {
  [ENTRY.imQqbot]: 'im-qqbot（官方 QQ Bot 通道）',
  [ENTRY.whale]: 'dsh-qq-whale（preset 与工具面）',
  [ENTRY.voice]: 'dsh-qq-voice（语音合成）',
};
