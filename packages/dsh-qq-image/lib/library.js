/**
 * 表情包库：目录里的图片文件 + 一个 `index.json` 索引。
 *
 * 设计取舍：
 *   - **文件名就是 `<name>.<ext>`**，索引只负责「名字 / 标签 / 字节数 / 入库时间 / mime」，
 *     图片内容本身是普通文件——不塞进数据库，用户可以直接拿资源管理器看、复制、备份。
 *   - **去重按 sha256**：群里的表情包每次转发文件名都不一样，但字节一致；
 *     索引的键就是 sha256，同一张图第二次 add 直接返回 `duplicate:true`，不落第二份。
 *   - **体积只警告、不删**：老版本按 90KB 硬阈值删过用户图（坑），现在只设软上限
 *     （stickerMaxFiles / stickerMaxMB），超了在 list/stats 回 `warning`，删不删由用户决定。
 *   - **索引损坏自愈**：`index.json` 被写坏（非法 JSON / 结构不对）时当空索引处理并覆盖写回，
 *     绝不让一个坏文件把插件搞崩；图片文件还在，用户可重新 add。
 *
 * 本模块不注册工具、不读配置：所有路径/上限都由调用方传入，便于单测。
 */

import fs from 'node:fs';
import path from 'node:path';

import { sha256Hex } from 'dsh-qq-core/hash';
import { MB } from './config.js';

/** 索引文件名。 */
export const INDEX_FILE = 'index.json';

/** 支持的图片扩展名（自动收图也用它过滤）。 */
export const IMAGE_EXTS = Object.freeze(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif']);

/** mime → 扩展名。 */
const MIME_EXT = Object.freeze({
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
});

/** 扩展名 → mime。 */
const EXT_MIME = Object.freeze({
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
});

/** @returns {{version: 1, items: Record<string, any>}} */
export function emptyIndex() {
  return { version: 1, items: {} };
}

/** @param {string} dir @returns {string} */
export function indexPath(dir) {
  return path.join(dir, INDEX_FILE);
}

/**
 * 原子写索引：先写临时文件再 rename，避免进程中途退出留下半个 JSON。
 *
 * @param {string} dir
 * @param {{version: 1, items: Record<string, any>}} index
 */
export function writeIndex(dir, index) {
  fs.mkdirSync(dir, { recursive: true });
  const target = indexPath(dir);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(index, null, 2), 'utf8');
  fs.renameSync(tmp, target);
}

/**
 * 读索引；文件不存在 / 非法 JSON / 结构不对都返回空索引，并把空索引写回去（自愈）。
 *
 * @param {string} dir
 * @returns {{version: 1, items: Record<string, any>}}
 */
export function readIndex(dir) {
  try {
    const parsed = JSON.parse(fs.readFileSync(indexPath(dir), 'utf8'));
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('bad index root');
    const rawItems = parsed.items;
    if (rawItems === null || typeof rawItems !== 'object' || Array.isArray(rawItems)) throw new Error('bad index items');
    const items = {};
    for (const [hash, raw] of Object.entries(rawItems)) {
      if (raw === null || typeof raw !== 'object') continue;
      if (typeof raw.name !== 'string' || raw.name === '') continue;
      if (typeof raw.bytes !== 'number' || !Number.isFinite(raw.bytes) || raw.bytes < 0) continue;
      const tags = Array.isArray(raw.tags)
        ? [...new Set(raw.tags.filter((tag) => typeof tag === 'string' && tag.trim() !== '').map((tag) => tag.trim()))]
        : [];
      items[hash] = {
        name: raw.name,
        tags,
        bytes: raw.bytes,
        addedAt: typeof raw.addedAt === 'string' && raw.addedAt !== '' ? raw.addedAt : new Date(0).toISOString(),
        ...(typeof raw.mime === 'string' && raw.mime !== '' ? { mime: raw.mime } : {}),
      };
    }
    return { version: 1, items };
  } catch {
    // 自愈：坏索引直接覆盖成空索引（写失败也不影响本次返回空库）。
    const empty = emptyIndex();
    try {
      writeIndex(dir, empty);
    } catch { /* 目录不可写就保持空内存视图 */ }
    return empty;
  }
}

/** @param {unknown} value @returns {string} */
export function normalizeTags(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .filter((tag) => typeof tag === 'string')
    .map((tag) => tag.trim())
    .filter((tag) => tag !== ''))];
}

/**
 * 由 mime / 字节魔数推断扩展名（不带点）。
 *
 * @param {Uint8Array} bytes
 * @param {string} [mime]
 * @returns {string}
 */
export function extOf(bytes, mime) {
  const declared = typeof mime === 'string' ? mime.split(';')[0].trim().toLowerCase() : '';
  if (MIME_EXT[declared] !== undefined) return MIME_EXT[declared];
  if (bytes.length >= 2 && bytes[0] === 0x89 && bytes[1] === 0x50) return 'png';
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpg';
  if (bytes.length >= 3 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'gif';
  if (bytes.length >= 12 && Buffer.from(bytes.subarray(8, 12)).toString('latin1') === 'WEBP') return 'webp';
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'bmp';
  return 'png';
}

/** @param {string} ext @returns {string} */
export function mimeOfExt(ext) {
  return EXT_MIME[String(ext).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * 名字清洗：去掉路径分隔符与文件系统保留字符，避免 `name` 把文件写出目录。
 *
 * @param {unknown} value
 * @returns {string} 清洗后的名字（可能为空串）
 */
export function sanitizeName(value) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
    .trim();
}

/** @param {string} dir @param {string} name @param {string} ext @returns {string | null} */
function existingFile(dir, name, ext) {
  const target = path.join(dir, `${name}.${ext}`);
  return fs.existsSync(target) ? target : null;
}

/**
 * 在目录里找 `<name>.<任意图片扩展名>`（索引没记扩展名时兜底）。
 *
 * @param {string} dir
 * @param {string} name
 * @returns {string | null}
 */
function findFileByName(dir, name) {
  let entries;
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (!entry.startsWith(`${name}.`)) continue;
    const ext = entry.slice(name.length + 1).toLowerCase();
    if (!IMAGE_EXTS.includes(ext)) continue;
    return path.join(dir, entry);
  }
  return null;
}

/**
 * 生成不冲突的名字：`name` 已存在就依次试 `name-2`、`name-3`……
 *
 * @param {string} dir
 * @param {{items: Record<string, any>}} index
 * @param {string} base
 * @param {string} ext
 * @returns {string}
 */
function uniqueName(dir, index, base, ext) {
  const taken = new Set(Object.values(index.items).map((item) => item.name));
  let candidate = base;
  let serial = 2;
  while (taken.has(candidate) || existingFile(dir, candidate, ext) !== null) {
    candidate = `${base}-${serial}`;
    serial += 1;
  }
  return candidate;
}

/** @param {{items: Record<string, any>}} index @param {string} name */
function entryByName(index, name) {
  for (const [hash, item] of Object.entries(index.items)) {
    if (item.name === name) return { hash, item };
  }
  return null;
}

/**
 * 入库一张图片（sha256 去重）。
 *
 * @param {{
 *   dir: string,
 *   bytes: Uint8Array,
 *   mime?: string,
 *   name?: string,
 *   tags?: string[],
 *   maxBytes?: number,
 *   now?: () => number,
 * }} options
 * @returns {{ok: true, duplicate: boolean, name: string, hash: string, bytes: number, tags: string[]}
 *   | {ok: false, reason: 'too_large'|'empty'|'write_failed', message: string}}
 */
export function addImage(options) {
  const dir = options.dir;
  const bytes = Buffer.from(options.bytes ?? []);
  const now = typeof options.now === 'function' ? options.now : Date.now;
  if (bytes.length === 0) return { ok: false, reason: 'empty', message: '图片字节为空，未入库' };

  const maxBytes = Number.isFinite(options.maxBytes) && options.maxBytes > 0 ? options.maxBytes : Infinity;
  if (bytes.length > maxBytes) {
    return { ok: false, reason: 'too_large', message: `图片 ${formatBytes(bytes.length)} 超过上限 ${formatBytes(maxBytes)}` };
  }

  const index = readIndex(dir);
  const hash = sha256Hex(bytes);
  const existing = index.items[hash];
  if (existing !== undefined) {
    return { ok: true, duplicate: true, name: existing.name, hash, bytes: existing.bytes, tags: [...existing.tags] };
  }

  const ext = extOf(bytes, options.mime);
  const base = sanitizeName(options.name) || `sticker-${hash.slice(0, 8)}`;
  const name = uniqueName(dir, index, base, ext);
  const tags = normalizeTags(options.tags);
  const mime = typeof options.mime === 'string' && options.mime !== '' ? options.mime : mimeOfExt(ext);

  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${name}.${ext}`), bytes);
  } catch (error) {
    return { ok: false, reason: 'write_failed', message: `写文件失败：${error instanceof Error ? error.message : String(error)}` };
  }

  index.items[hash] = { name, tags, bytes: bytes.length, addedAt: new Date(now()).toISOString(), mime };
  try {
    writeIndex(dir, index);
  } catch (error) {
    // 索引写失败就把刚落的文件删掉，保持「文件与索引一致」。
    try {
      fs.rmSync(path.join(dir, `${name}.${ext}`), { force: true });
    } catch { /* 删不掉也只能算了 */ }
    return { ok: false, reason: 'write_failed', message: `写索引失败：${error instanceof Error ? error.message : String(error)}` };
  }

  return { ok: true, duplicate: false, name, hash, bytes: bytes.length, tags };
}

/**
 * 累加标签（自动去重）。
 *
 * @param {string} dir
 * @param {string} name
 * @param {string[]} tags
 * @returns {{ok: true, name: string, tags: string[]} | {ok: false, reason: 'not_found', message: string}}
 */
export function tagImage(dir, name, tags) {
  const index = readIndex(dir);
  const found = entryByName(index, name);
  if (found === null) return { ok: false, reason: 'not_found', message: `表情包里没有「${name}」` };
  const merged = [...new Set([...found.item.tags, ...normalizeTags(tags)])];
  found.item.tags = merged;
  try {
    writeIndex(dir, index);
  } catch (error) {
    return { ok: false, reason: 'write_failed', message: `写索引失败：${error instanceof Error ? error.message : String(error)}` };
  }
  return { ok: true, name, tags: merged };
}

/**
 * 删除一张表情包：删文件 + 删索引项。
 *
 * @param {string} dir
 * @param {string} name
 * @returns {{ok: true, name: string, removedFile: boolean} | {ok: false, reason: 'not_found', message: string}}
 */
export function removeImage(dir, name) {
  const index = readIndex(dir);
  const found = entryByName(index, name);
  if (found === null) {
    // 索引里没有但目录里可能有孤儿文件：也允许按名字删掉。
    const orphan = findFileByName(dir, name);
    if (orphan === null) return { ok: false, reason: 'not_found', message: `表情包里没有「${name}」` };
    try {
      fs.rmSync(orphan, { force: true });
    } catch (error) {
      return { ok: false, reason: 'write_failed', message: `删除失败：${error instanceof Error ? error.message : String(error)}` };
    }
    return { ok: true, name, removedFile: true };
  }

  let removedFile = false;
  const file = findFileByName(dir, name);
  if (file !== null) {
    try {
      fs.rmSync(file, { force: true });
      removedFile = true;
    } catch (error) {
      return { ok: false, reason: 'write_failed', message: `删除文件失败：${error instanceof Error ? error.message : String(error)}` };
    }
  }

  delete index.items[found.hash];
  try {
    writeIndex(dir, index);
  } catch (error) {
    return { ok: false, reason: 'write_failed', message: `写索引失败：${error instanceof Error ? error.message : String(error)}` };
  }
  return { ok: true, name, removedFile };
}

/**
 * 列出表情包。
 *
 * @param {string} dir
 * @param {{tag?: string, limit?: number}} [options]
 * @returns {{total: number, items: {name: string, tags: string[], bytes: number, addedAt: string}[]}}
 */
export function listImages(dir, options = {}) {
  const index = readIndex(dir);
  const tag = typeof options.tag === 'string' ? options.tag.trim() : '';
  const limit = Number.isFinite(options.limit) ? Math.max(1, Math.floor(options.limit)) : 20;
  let entries = Object.entries(index.items).map(([hash, item]) => ({ hash, ...item }));
  if (tag !== '') entries = entries.filter((entry) => entry.tags.includes(tag));
  entries.sort((left, right) => String(right.addedAt).localeCompare(String(left.addedAt)));
  const total = entries.length;
  const items = entries.slice(0, limit).map(({ name, tags, bytes, addedAt }) => ({ name, tags, bytes, addedAt }));
  return { total, items };
}

/**
 * 库总览：数量与总字节数。
 *
 * @param {string} dir
 * @returns {{total: number, bytes: number, dir: string}}
 */
export function libraryStats(dir) {
  const index = readIndex(dir);
  const items = Object.values(index.items);
  return {
    total: items.length,
    bytes: items.reduce((sum, item) => sum + (Number.isFinite(item.bytes) ? item.bytes : 0), 0),
    dir,
  };
}

/**
 * 软上限警告：只警告，不删。
 *
 * @param {{stickerMaxFiles: number, stickerMaxMB: number}} cfg
 * @param {{total: number, bytes: number}} stats
 * @returns {string} 空串 = 无警告
 */
export function limitsWarning(cfg, stats) {
  const warnings = [];
  if (stats.total > cfg.stickerMaxFiles) {
    warnings.push(`表情包数量 ${stats.total} 超过软上限 ${cfg.stickerMaxFiles}（不会自动删，请手动清理）`);
  }
  const maxBytes = cfg.stickerMaxMB * MB;
  if (stats.bytes > maxBytes) {
    warnings.push(`表情包总体积 ${formatBytes(stats.bytes)} 超过软上限 ${formatBytes(maxBytes)}（不会自动删，请手动清理）`);
  }
  return warnings.join('；');
}

/**
 * 按名字或标签取一张表情包（多个命中时随机挑一个）。
 *
 * @param {string} dir
 * @param {{query?: string, tag?: string}} [options]
 * @returns {{ok: true, name: string, tags: string[], bytes: Buffer, mime: string}
 *   | {ok: false, reason: 'sticker_not_found'|'sticker_file_missing'|'sticker_unreadable', message: string}}
 */
export function resolveSticker(dir, options = {}) {
  const query = typeof options.query === 'string' ? options.query.trim() : '';
  const tag = typeof options.tag === 'string' ? options.tag.trim() : '';
  const index = readIndex(dir);
  const entries = Object.entries(index.items).map(([hash, item]) => ({ hash, ...item }));

  let matches = [];
  if (query !== '') {
    matches = entries.filter((entry) => entry.name === query);
    if (matches.length === 0) matches = entries.filter((entry) => entry.tags.includes(query));
    if (matches.length === 0) matches = entries.filter((entry) => entry.name.includes(query));
  } else if (tag !== '') {
    matches = entries.filter((entry) => entry.tags.includes(tag));
  } else {
    // 裸 `sticker`（既没名字也没 tag）= 从整个库里随机抽一张。
    matches = entries;
  }

  if (matches.length === 0) {
    const what = query !== '' ? `「${query}」` : (tag !== '' ? `标签「${tag}」` : '');
    return {
      ok: false,
      reason: 'sticker_not_found',
      message: what === ''
        ? '表情包库是空的：先用 sticker_manage add 收几张，或直接 image_send 一个 path/url'
        : `表情包里找不到${what}（用 sticker_manage list 看看有什么）`,
    };
  }

  const picked = matches[Math.floor(Math.random() * matches.length)];
  const file = findFileByName(dir, picked.name);
  if (file === null) {
    return { ok: false, reason: 'sticker_file_missing', message: `索引里有「${picked.name}」但文件不在：建议 sticker_manage remove 后重新 add` };
  }
  try {
    const bytes = fs.readFileSync(file);
    const ext = path.extname(file).slice(1);
    return { ok: true, name: picked.name, tags: [...picked.tags], bytes, mime: picked.mime ?? mimeOfExt(ext) };
  } catch (error) {
    return { ok: false, reason: 'sticker_unreadable', message: `读不到「${picked.name}」：${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * 人类可读的体积。
 *
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '?';
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < MB) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / MB).toFixed(1)}MB`;
}
