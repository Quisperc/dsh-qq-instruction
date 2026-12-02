/**
 * 配置项的「块级」读写 —— 逐项导出/导入的基础。
 *
 * 为什么不用 YAML 库：
 *   - `yaml`（eemeli，能保注释）只存在于 DSH 自己的 node_modules 里，插件运行时解析不到；
 *   - `js-yaml` 会把整份文档重新序列化：注释全丢、行宽与引号风格全变。
 *   用户配置里那些「为什么这么写」的注释是资产，不能因为导入一次备份就被抹掉。
 *   所以这里只做**行扫描**：按缩进与键名定位配置块，整块替换，其余字节原样保留。
 *
 * 块的结构（2026-12-02 换成官方 QQ Bot 协议后的实测形状）：
 *   - id: im-qqbot          ← 条目，顶格
 *     name: '...'           ← 缩进 2
 *     config:               ← 缩进 2（容器）
 *       appId: '102049577'  ← 缩进 4 ← 一级项
 *       access:             ← 缩进 4 ← 映射型一级项：它的子键才是可选项
 *         c2cMode: open     ← 缩进 6 ← 二级项
 *       sendFile:
 *         extraRoots:
 *           - /path         ← 列表仍是「值」，所以 extraRoots 是二级叶子项
 *
 * 一条配置项 = 一个**能独立选择的一级或二级键**，路径用点号表示
 * （`im-qqbot.appId`、`im-qqbot.access.c2cMode`、`im-qqbot.sendFile.extraRoots`）。
 *
 * 为什么二级键要拆开：`access` 下面 c2cMode / c2cAllow / groupMode / groupAllow 是四件
 * 不同的事（谁能私聊、谁能进群），整段一起备份会让「只想改一条准入规则」变成整段覆盖；
 * 而 `sendFile.extraRoots` 里是路径列表，单独拿出来才能在换机时精确替换。
 */

import { ENTRY_IDS } from './constants.js';

/** 容器键名：三个条目的设置都挂在 `config:` 下。 */
const CONTAINER_KEY = 'config';

/** 二级扫描深度上限：官方协议只有两层（access.* / sendFile.* / media.* / vision.*）。 */
const MAX_DEPTH = 2;

/**
 * 配置项的中文标签。
 *
 * 键名（一级）或完整路径（二级，用点号）都能命中；未列出的键原样显示，
 * 所以插件加新键不会因为这里没登记而消失。
 */
const LABELS = {
  // ── im-qqbot（官方 QQ Bot 通道）─────────────────────────────────────────
  appId: 'appId（机器人 AppID）',
  appSecret: 'appSecret（机器人密钥，敏感）',
  preset: 'preset（QQ 会话用的 agent preset）',
  cwd: 'cwd（QQ 会话工作区目录）',
  requireMention: 'requireMention（群里是否必须 @ 才响应）',
  groupPrompt: 'groupPrompt（群聊附加系统提示）',
  directPrompt: 'directPrompt（私聊附加系统提示）',
  streaming: 'streaming（流式回复）',
  maxQueue: 'maxQueue（单会话排队上限）',
  historyLimit: 'historyLimit（带入的历史消息条数）',
  'access.c2cMode': 'access.c2cMode（私聊准入：open / allowlist / disabled）',
  'access.c2cAllow': 'access.c2cAllow（私聊白名单 OpenID 列表）',
  'access.groupMode': 'access.groupMode（群聊准入：open / allowlist / disabled）',
  'access.groupAllow': 'access.groupAllow（群白名单 OpenID 列表）',
  'proactiveDelivery.externalTurns': 'proactiveDelivery.externalTurns（非 QQ 输入回合是否回推）',
  'media.enabled': 'media.enabled（是否下载图片/视频等媒体）',
  'media.maxMB': 'media.maxMB（媒体单文件大小上限）',
  'vision.maxBytes': 'vision.maxBytes（视觉理解单图上限）',
  'vision.maxTokens': 'vision.maxTokens（视觉理解输出上限）',
  'sendFile.restrictPaths': 'sendFile.restrictPaths（发送文件是否走路径白名单）',
  'sendFile.extraRoots': 'sendFile.extraRoots（额外允许发送的根目录）',
  'sendFile.sendPresentedFiles': 'sendFile.sendPresentedFiles（是否自动发送 present 交付文件）',
  'sendFile.maxFiles': 'sendFile.maxFiles（单轮最多投递文件数）',

  // ── dsh-qq-whale（preset 与工具面）─────────────────────────────────────
  enabled: 'enabled（插件总开关）',
  mode: 'mode（工具面收窄强度：off / guard / hide）',
  allowTools: 'allowTools（QQ 会话工具白名单）',

  // ── dsh-qq-voice（语音合成，不发送）────────────────────────────────────
  ttsBaseUrl: 'ttsBaseUrl（TTS 端点）',
  ttsModel: 'ttsModel（TTS 型号）',
  ttsVoice: 'ttsVoice（默认音色 id）',
  apiKey: 'apiKey（TTS API key，敏感）',
  apiKeyEnv: 'apiKeyEnv（key 的环境变量名）',
  format: 'format（音频格式）',
  outDir: 'outDir（音频落盘目录）',
  keepFiles: 'keepFiles（保留最近多少个音频文件）',
  maxChars: 'maxChars（单条最多字数）',
  maxPerHour: 'maxPerHour（每小时上限）',
  cooldownSec: 'cooldownSec（两条之间的冷却秒数）',
  voices: 'voices（可选音色清单）',
  seedMode: 'seedMode（seed 取值策略）',
  defaultSeed: 'defaultSeed（默认 seed）',
  defaultRate: 'defaultRate（默认语速）',
  defaultPitch: 'defaultPitch（默认音调）',
  defaultVolume: 'defaultVolume（默认音量）',
  requestTemplate: 'requestTemplate（自定义请求体模板）',
  timeoutMs: 'timeoutMs（合成请求超时）',
};

/**
 * 这些键名/路径出现在块内 → 该块算敏感（密钥）。
 * 用内容判断而不是按 item id 写死：以后新增凭据类键也能自动识别。
 */
const SENSITIVE_PATTERN = /(?:^|\n)\s*(?:appSecret|apiKey|accessToken|token|secret)\s*:/i;

/** 明确按路径标记的敏感项（兜底：块内容为空时也能标出来）。 */
const SENSITIVE_PATHS = new Set(['im-qqbot.appSecret', 'im-qqbot.appId', 'voice.apiKey']);

/** 按行算缩进（空格数；tab 记 1）。 */
function indentOf(line) {
  const match = /^[ \t]*/.exec(line);
  return match === null ? 0 : match[0].length;
}

/** 空行或整行注释：计算块边界时要跳过（注释属于谁由缩进决定，这里只用来找边界）。 */
function isBlankOrComment(line) {
  const trimmed = line.trim();
  return trimmed === '' || trimmed.startsWith('#');
}

/**
 * 找 `- id: xxx` 条目的行区间（通用：任何条目 id 都能定位）。
 * @param {string[]} lines
 * @param {string} entryId 形如 `- id: im-qqbot`
 * @returns {{ start:number, end:number } | null} end 不含
 */
export function findEntryRange(lines, entryId) {
  const needle = String(entryId ?? '').trim();
  const start = lines.findIndex((line) => line.trimEnd() === needle);
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^- id: /.test(lines[i])) { end = i; break; }
  }
  return { start, end };
}

/**
 * 找容器（`config:`）行与它的一级子键缩进。
 * @param {string[]} lines
 * @param {{start:number,end:number}} range
 * @returns {{ containerLine:number, containerIndent:number, itemIndent:number } | null}
 */
export function findContainer(lines, range) {
  for (let i = range.start + 1; i < range.end; i += 1) {
    if (isBlankOrComment(lines[i])) continue;
    const match = /^([ ]+)([A-Za-z_][A-Za-z0-9_.-]*):(\s*)$/.exec(lines[i]);
    if (match === null) continue;
    if (match[2] !== CONTAINER_KEY) continue;
    const containerIndent = match[1].length;
    return { containerLine: i, containerIndent, itemIndent: containerIndent + 2 };
  }
  return null;
}

/**
 * 一个键行是否「映射型头部」：`access:` 后面没有任何值，且子行里第一行是非列表的键行。
 *
 * 判据只看下一行有内容的行：
 *   - `c2cMode: open`（键行）→ 映射型 → 值得继续拆二级项；
 *   - `- /path`（列表项）→ 列表是这个键的**值** → 不拆，整体算一项；
 *   - 其他（标量/块标量内容）→ 不拆。
 *
 * @param {string[]} lines
 * @param {number} keyLine 键行下标
 * @param {number} to 条目结尾
 * @param {number} indent 键行缩进
 */
function isMappingHeader(lines, keyLine, to, indent) {
  if (!/:\s*$/.test(lines[keyLine])) return false;
  for (let i = keyLine + 1; i < to; i += 1) {
    if (isBlankOrComment(lines[i])) continue;
    if (indentOf(lines[i]) <= indent) return false;
    return /^[ ]+[A-Za-z_][A-Za-z0-9_.-]*:/.test(lines[i]);
  }
  return false;
}

/**
 * 扫出容器下的配置项（一级；映射型的再拆一层二级）。
 *
 * 边界规则：一项从它的键行开始，到**下一个同级或更外层的非空非注释行**为止。
 * 块标量（`|`）与列表的内容行缩进更深，天然落在块内；空行归属于当前块。
 *
 * @param {string[]} lines
 * @param {number} from 容器键行 + 1
 * @param {number} to 条目结尾
 * @param {number} itemIndent 一级子键的缩进
 * @returns {{ path:string, key:string, parent?:string, start:number, end:number, indent:number }[]}
 *   `path` 是点号路径（`access.c2cMode`），`key` 是最后一段，`start/end` 是行区间。
 */
export function scanItems(lines, from, to, itemIndent) {
  const out = [];
  let i = from;
  while (i < to) {
    const line = lines[i];
    if (isBlankOrComment(line)) { i += 1; continue; }
    const indent = indentOf(line);
    if (indent > itemIndent) { i += 1; continue; }
    if (indent < itemIndent) break;
    const match = /^[ ]+([A-Za-z_][A-Za-z0-9_.-]*):/.exec(line);
    if (match === null) { i += 1; continue; }
    const key = match[1];
    const start = i;
    let end = i + 1;
    while (end < to) {
      if (isBlankOrComment(lines[end])) { end += 1; continue; }
      if (indentOf(lines[end]) <= itemIndent) break;
      end += 1;
    }
    while (end > start + 1 && isBlankOrComment(lines[end - 1])) end -= 1;

    if (MAX_DEPTH > 1 && isMappingHeader(lines, start, end, itemIndent)) {
      // 映射型：把子键逐个当成独立项（二级）
      const childIndent = itemIndent + 2;
      let j = start + 1;
      while (j < end) {
        if (isBlankOrComment(lines[j])) { j += 1; continue; }
        if (indentOf(lines[j]) !== childIndent) { j += 1; continue; }
        const child = /^[ ]+([A-Za-z_][A-Za-z0-9_.-]*):/.exec(lines[j]);
        if (child === null) { j += 1; continue; }
        const childStart = j;
        let childEnd = j + 1;
        while (childEnd < end) {
          if (isBlankOrComment(lines[childEnd])) { childEnd += 1; continue; }
          if (indentOf(lines[childEnd]) <= childIndent) break;
          childEnd += 1;
        }
        while (childEnd > childStart + 1 && isBlankOrComment(lines[childEnd - 1])) childEnd -= 1;
        out.push({
          path: `${key}.${child[1]}`,
          key: child[1],
          parent: key,
          start: childStart,
          end: childEnd,
          indent: childIndent,
        });
        j = childEnd;
      }
      i = end;
      continue;
    }

    out.push({ path: key, key, start, end, indent: itemIndent });
    i = end;
  }
  return out;
}

/**
 * 去掉公共缩进：块在包里以「0 缩进」保存，导入时再按目标缩进还原。
 * 这样目标机缩进略有不同也能贴进去。
 * 空行保持空（不补空格），否则块标量的排版会被改变。
 *
 * @param {string[]} blockLines
 * @param {number} indent 要剥掉的缩进
 * @returns {string}
 */
export function deindent(blockLines, indent) {
  return blockLines
    .map((line) => {
      if (line.trim() === '') return '';
      return line.length >= indent ? line.slice(indent) : line.replace(/^[ \t]+/, '');
    })
    .join('\n');
}

/**
 * 给块补缩进（deindent 的逆操作）。
 * @param {string} blockText
 * @param {number} indent
 * @returns {string[]}
 */
export function reindent(blockText, indent) {
  const pad = ' '.repeat(indent);
  return String(blockText ?? '')
    .replace(/\s+$/, '')
    .split('\n')
    .map((line) => (line.trim() === '' ? '' : `${pad}${line}`));
}

/** 键名/路径 → 中文标签（未列出就原样返回）。 */
export function labelOf(key) {
  const name = String(key ?? '');
  return LABELS[name] ?? `${name}（未登记的配置项）`;
}

/** 判断 key 是否凭据类（用于打码，不看路径）。 */
function isSecretKey(key) {
  return /(?:secret|token|apikey|key)$/i.test(String(key ?? ''));
}

/**
 * 把敏感值打码，用于**展示**（预览、UI），不用于落盘。
 *
 * 只打码值的部分：键名与缩进保留，用户还能看出「这一项确实有值」，
 * 而不必把密钥摆在屏幕上。
 *
 * @param {string} blockText 块文本（de-indented）
 * @param {string} [path] 配置项路径（用于路径级白名单，如 im-qqbot.appSecret）
 * @returns {string}
 */
export function maskSecrets(blockText, path) {
  const text = String(blockText ?? '');
  const pathIsSecret = SENSITIVE_PATHS.has(String(path ?? ''));
  const out = [];
  let maskingValue = false;
  for (const line of text.split('\n')) {
    const keyMatch = /^(\s*)([A-Za-z_][A-Za-z0-9_.-]*)(\s*):(.*)$/.exec(line);
    if (keyMatch !== null) {
      const [, pad, key, gap, rest] = keyMatch;
      const value = rest.trim();
      const secret = pathIsSecret || isSecretKey(key);
      if (!secret) {
        maskingValue = false;
        out.push(line);
        continue;
      }
      if (value === '' || value === '|' || value === '|-' || value === '>' || value === '>-') {
        // 块标量/折行：键行保留，后续更深缩进的内容整段打码
        out.push(`${pad}${key}${gap}:${value === '' ? '' : ` ${value}`}`);
        maskingValue = true;
      } else {
        out.push(`${pad}${key}${gap}: ***`);
        maskingValue = false;
      }
      continue;
    }
    if (maskingValue && line.trim() !== '') {
      out.push(line.replace(/^(\s*).*$/, '$1***'));
      continue;
    }
    maskingValue = false;
    out.push(line);
  }
  return out.join('\n');
}

/** 判断一个块是否含敏感内容（凭据类）。 */
export function isSensitiveBlock(blockText, path) {
  if (SENSITIVE_PATHS.has(String(path ?? ''))) return true;
  return SENSITIVE_PATTERN.test(String(blockText ?? ''));
}

/**
 * 从 patch 全文里读出某个条目的全部配置项。
 *
 * @param {string} patchText
 * @param {string} entryId 形如 `- id: im-qqbot`
 * @returns {{ ok:boolean, present:boolean, items:{path:string,key:string,parent?:string,block:string,bytes:number,sensitive:boolean,indent:number}[], error?:string }}
 *   `present:false` 表示**这个条目段整个不存在**（例如目标机没装 voice）。
 */
export function readEntryItems(patchText, entryId) {
  const text = String(patchText ?? '');
  const lines = text.split('\n');
  const range = findEntryRange(lines, entryId);
  if (range === null) return { ok: true, present: false, items: [] };
  const container = findContainer(lines, range);
  if (container === null) return { ok: true, present: true, items: [] };

  const scanned = scanItems(lines, container.containerLine + 1, range.end, container.itemIndent);
  const items = scanned.map((entry) => {
    const blockLines = lines.slice(entry.start, entry.end);
    const block = deindent(blockLines, entry.indent);
    return {
      path: entry.path,
      key: entry.key,
      parent: entry.parent,
      indent: entry.indent,
      block,
      bytes: Buffer.byteLength(`${block}\n`, 'utf8'),
      sensitive: isSensitiveBlock(block, entry.path),
    };
  });
  return { ok: true, present: true, items, itemIndent: container.itemIndent };
}

/**
 * 只取一个配置项的块文本（de-indented）。不存在返回 undefined。
 * @param {string} patchText
 * @param {string} entryId
 * @param {string} path 点号路径（`access.c2cMode`）
 */
export function readItemBlock(patchText, entryId, path) {
  const result = readEntryItems(patchText, entryId);
  if (result.ok !== true) return undefined;
  return result.items.find((item) => item.path === String(path))?.block;
}

/**
 * 把某个配置项替换成新块（**只动这一项**，其余字节不变）。
 *
 * 情形：
 *   1. 一级项已存在 → 原地整块替换；
 *   2. 一级项不存在 → 插到容器末尾（按容器缩进）；
 *   3. 条目段不存在 → 追加 `- id: xxx` + `config:` + 该项（最小可用段）；
 *   4. 二级项（`access.c2cMode`）：父块不存在则先建父块，再插子键。
 *
 * 为什么不做「整段替换」：那是 0.4.0 及以前的行为——用户勾一项也会把整段覆盖，
 * 连他没勾的配置一起改，注释也被换掉。这就是用户说的「侵入式」。
 *
 * @param {string} patchText
 * @param {string} entryId
 * @param {string} path 点号路径（一级 `appId`，二级 `access.c2cMode`）
 * @param {string} blockText de-indented 的新块
 * @returns {{ ok:boolean, text:string, action:'replace'|'insert'|'create-section', error?:string }}
 */
export function writeItemBlock(patchText, entryId, path, blockText) {
  const text = String(patchText ?? '');
  const segments = String(path ?? '').split('.').filter((part) => part !== '');
  if (segments.length === 0) {
    return { ok: false, text, action: 'replace', error: '配置项路径为空' };
  }
  if (segments.length > MAX_DEPTH) {
    return { ok: false, text, action: 'replace', error: `配置项路径超过 ${MAX_DEPTH} 层：${path}` };
  }
  const lines = text.split('\n');
  const range = findEntryRange(lines, entryId);

  if (range === null) {
    // 条目段不存在：造一个最小段（二级项把父块一起写出来）
    const body = segments.length === 1
      ? reindent(blockText, 4)
      : [
        `${' '.repeat(4)}${segments[0]}:`,
        ...reindent(blockText, 6),
      ];
    const section = [entryId, `  name: '${entryId.replace(/^- id: /, '')}'`, '  config:', ...body];
    const trimmed = text.replace(/\s+$/, '');
    return { ok: true, text: `${trimmed}\n\n${section.join('\n')}\n`, action: 'create-section' };
  }

  const container = findContainer(lines, range);
  if (container === null) {
    // 条目在但没有「块状」config:。先确认不是行内流式写法（`config: {a: 1}`）。
    const inline = lines.findIndex((line, index) => index > range.start && index < range.end
      && /^\s*config\s*:\s*\S/.test(line) && !/^\s*config\s*:\s*$/.test(line));
    if (inline >= 0) {
      return {
        ok: false,
        text: String(patchText ?? ''),
        action: 'replace',
        error: `第 ${inline + 1} 行的 config 是行内流式写法（config: {...}），本插件只支持块状写法；`
          + '请先在设置页或手工把它改成块状，否则写入会产生重复键',
      };
    }
    const body = segments.length === 1
      ? reindent(blockText, 4)
      : [`${' '.repeat(4)}${segments[0]}:`, ...reindent(blockText, 6)];
    lines.splice(range.start + 1, 0, '  config:', ...body);
    return { ok: true, text: lines.join('\n'), action: 'insert' };
  }

  const scanned = scanItems(lines, container.containerLine + 1, range.end, container.itemIndent);

  if (segments.length === 1) {
    const existing = scanned.find((entry) => entry.path === segments[0]);
    const block = reindent(blockText, container.itemIndent);
    if (existing !== undefined) {
      lines.splice(existing.start, existing.end - existing.start, ...block);
      return { ok: true, text: lines.join('\n'), action: 'replace' };
    }
    const lastEnd = scanned.length > 0 ? scanned[scanned.length - 1].end : container.containerLine + 1;
    lines.splice(lastEnd, 0, ...block);
    return { ok: true, text: lines.join('\n'), action: 'insert' };
  }

  // ── 二级项 ───────────────────────────────────────────────────────────────
  const [parent, child] = segments;
  const childIndent = container.itemIndent + 2;
  const fullPath = `${parent}.${child}`;
  const existing = scanned.find((entry) => entry.path === fullPath);
  const block = reindent(blockText, childIndent);

  if (existing !== undefined) {
    lines.splice(existing.start, existing.end - existing.start, ...block);
    return { ok: true, text: lines.join('\n'), action: 'replace' };
  }

  // 父块的键行
  const parentLine = lines.findIndex((line, index) => index > container.containerLine && index < range.end
    && indentOf(line) === container.itemIndent
    && new RegExp(`^[ ]+${parent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`).test(line));
  if (parentLine < 0) {
    // 连父块都没有：写一个只含子键的父块，插到容器末尾
    const parentBlock = [`${' '.repeat(container.itemIndent)}${parent}:`, ...block];
    const lastEnd = scanned.length > 0 ? scanned[scanned.length - 1].end : container.containerLine + 1;
    lines.splice(lastEnd, 0, ...parentBlock);
    return { ok: true, text: lines.join('\n'), action: 'insert' };
  }

  // 父块存在：把它下面已有的子项按行算出插入点，插到最后一个子项之后
  let parentEnd = parentLine + 1;
  while (parentEnd < range.end) {
    if (isBlankOrComment(lines[parentEnd])) { parentEnd += 1; continue; }
    if (indentOf(lines[parentEnd]) <= container.itemIndent) break;
    parentEnd += 1;
  }
  while (parentEnd > parentLine + 1 && isBlankOrComment(lines[parentEnd - 1])) parentEnd -= 1;
  lines.splice(parentEnd, 0, ...block);
  return { ok: true, text: lines.join('\n'), action: 'insert' };
}

/** 全部可控条目（三个插件段）。 */
export const ENTRY_IDS_ALL = ENTRY_IDS;
