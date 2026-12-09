/**
 * `sticker_manage` 工具：表情包库的增删改查。
 *
 * 动作与返回：
 *   - `list`  ：按标签筛选 + 分页；`{ok:true, total, items:[{name,tags,bytes,addedAt}]}`；
 *   - `add`   ：从本地路径或 http(s) URL 收一张；sha256 已存在 → `{ok:true, duplicate:true, name}`；
 *   - `tag`   ：给已有表情包累加标签（自动去重）；
 *   - `remove`：删文件 + 删索引项；
 *   - `stats` ：库总览 `{ok:true, total, bytes, dir}`。
 *
 * 体积只警告不删（老版本按 90KB 硬删的坑）：超 stickerMaxFiles / stickerMaxMB 时
 * list/stats 带 `warning` 字段，删不删交给用户。
 *
 * 失败统一 `{ok:false, reason, message}`，不抛。
 */

import fs from 'node:fs';
import path from 'node:path';
import { readFileSync, readdirSync, statSync } from 'node:fs';

import { downloadWithLimit } from 'dsh-qq-core/media';

import {
  addImage,
  formatBytes,
  libraryStats,
  limitsWarning,
  listImages,
  mimeOfExt,
  removeImage,
  tagImage,
} from '../library.js';

/** 工具名：与 README 一致。 */
export const TOOL_NAME = 'sticker_manage';

/** 工具描述：写清每个 action 干什么、什么时候用。 */
/** 在目录里找最近 maxAgeMs 内修改的最新图片；没有返回 null。 */
export function newestImageIn(dir, maxAgeMs) {
  let entries = [];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  const now = Date.now();
  let best = null;
  for (const e of entries) {
    if (!e.isFile()) continue;
    if (!/\.(jpe?g|png|gif|webp|bmp|avif)$/i.test(e.name)) continue;
    const full = path.join(dir, e.name);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (now - st.mtimeMs > maxAgeMs) continue;
    if (best === null || st.mtimeMs > best.mtimeMs) best = { path: full, mtimeMs: st.mtimeMs };
  }
  return best;
}

export const TOOL_DESCRIPTION = [
  '管理 QQ 表情包库（图片文件 + index.json 索引）。',
  '当需要查看/收藏/整理表情包时调用：list=看看库里有什么（可按 tag 筛选）；add=把本地文件或网络图片收进库里（sha256 自动去重）；tag=给某张图加标签（累加去重）；remove=删掉一张；stats=看总数与占用。',
  'action=collect 表示「把当前会话刚收到的图收进库」——不用给 path：取 QQ 媒体目录里最新的一张（可传 maxAgeMinutes 限制时效，默认 10 分钟）。',
  'image_send 的 `sticker:<名字或标签>` 就是从这个库里取图。',
  '体积软上限只警告、不自动删（warning 字段）；去重按字节 sha256，同图重复 add 返回 duplicate:true。',
  '失败时返回 {ok:false, reason, message}。',
].join('');

/** 参数契约（隐式属性表，宿主 defineTool 会编译成 JSON Schema）。 */
export const PARAMETERS = {
  action: {
    type: 'string',
    required: true,
    description: 'list | add | tag | remove | stats',
  },
  path: {
    type: 'string',
    description: 'add 用：本地图片绝对路径（与 url 二选一）',
  },
  url: {
    type: 'string',
    description: 'add 用：http(s) 图片地址（与 path 二选一）',
  },
  name: {
    type: 'string',
    description: 'add 用：给表情包起名（默认取 sha256 前 8 位）；tag/remove 用：目标表情包的名字',
  },
  tags: {
    type: 'array',
    items: { type: 'string' },
    description: 'add/tag 用：标签列表（tag 是累加去重，不是覆盖）',
  },
  tag: {
    type: 'string',
    description: 'list 用：只列出带这个标签的表情包',
  },
  limit: {
    type: 'number',
    description: 'list 用：最多返回多少条（默认 20，1–200）',
  },
};

/** @param {string} reason @param {string} message */
function fail(reason, message) {
  return { ok: false, reason, message };
}

/** @param {unknown} error @returns {string} */
function describe(error) {
  if (error instanceof Error) {
    if (error.name === 'AbortError' || error.name === 'TimeoutError') return '请求超时或被取消';
    return error.message;
  }
  return String(error);
}

/** @param {unknown} value @returns {string[]} */
function stringArray(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => typeof item === 'string').map((item) => item.trim()).filter((item) => item !== '');
}

/**
 * 造工具定义（纯对象，便于单测直接调 execute）。
 *
 * @param {{
 *   getConfig: () => ReturnType<typeof import('../config.js').readConfig>,
 *   downloadImpl?: typeof downloadWithLimit,
 *   readFileImpl?: (filePath: string) => Promise<Buffer>,
 *   fetchImpl?: typeof fetch,
 *   logger?: {warn?: (message: string) => void, info?: (message: string) => void},
 * }} deps
 * @returns {any}
 */
export function createStickerTool(deps) {
  /**
   * @param {{path?: string, url?: string}} args
   * @returns {Promise<{ok: true, bytes: Buffer, mime: string} | {ok: false, reason: string, message: string}>}
   */
  async function readSource(args, cfg) {
    const localPath = typeof args?.path === 'string' ? args.path.trim() : '';
    const url = typeof args?.url === 'string' ? args.url.trim() : '';
    if ((localPath === '') === (url === '')) {
      return fail('bad_request', 'add 需要 path 或 url 二选一（不能都给，也不能都不给）');
    }

    if (localPath !== '') {
      const resolved = path.resolve(localPath);
      let bytes;
      try {
        bytes = await (typeof deps.readFileImpl === 'function' ? deps.readFileImpl : fs.promises.readFile)(resolved);
      } catch (error) {
        return fail('file_not_found', `读不到本地文件：${resolved}（${describe(error)}）`);
      }
      if (bytes.length === 0) return fail('empty', `本地文件是空的：${resolved}`);
      return { ok: true, bytes, mime: mimeOfExt(path.extname(resolved).slice(1)) };
    }

    // 表情包不设体积硬阈值（旧版 90KB 直接删的坑）：这里不按 maxImageMB 拦下载，
    // 上限只做软统计（stickerMaxMB）；真正的「装不下」由 QQ 上传接口决定。
    const download = typeof deps.downloadImpl === 'function' ? deps.downloadImpl : downloadWithLimit;
    const got = await download(url, 0, {
      timeoutMs: cfg.timeoutMs,
      fetchImpl: deps.fetchImpl,
    });
    if (got?.ok !== true) {
      return fail(got?.reason === 'too_large' ? 'too_large' : 'download_failed', got?.message ?? '下载图片失败');
    }
    if (got.bytes.length === 0) return fail('empty', '下载到的图片是空的');
    return { ok: true, bytes: got.bytes, mime: got.mime || '' };
  }

  return {
    name: TOOL_NAME,
    description: TOOL_DESCRIPTION,
    parameters: PARAMETERS,
    output: {
      schema: { type: 'json' },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },

    /**
     * @param {{action?: string, path?: string, url?: string, name?: string, tags?: string[], tag?: string, limit?: number}} args
     * @param {{agent?: any, sessionId?: string, signal?: AbortSignal}} _exec
     */
    async execute(args, _exec) {
      const cfg = deps.getConfig();
      if (cfg.enabled !== true) {
        return fail('disabled', '发图未启用：到「插件 → QQ 发图」打开总开关');
      }

      const action = typeof args?.action === 'string' ? args.action.trim().toLowerCase() : '';
      const dir = cfg.stickerDir;

      try {
        if (action === 'list') {
          const stats = libraryStats(dir);
          const tag = typeof args?.tag === 'string' ? args.tag.trim() : '';
          const limit = Number.isFinite(args?.limit) ? Math.min(200, Math.max(1, Math.floor(args.limit))) : 20;
          const listed = listImages(dir, { tag, limit });
          const warning = limitsWarning(cfg, stats);
          return {
            ok: true,
            total: listed.total,
            items: listed.items,
            ...(warning === '' ? {} : { warning }),
          };
        }

        if (action === 'add') {
          const read = await readSource(args ?? {}, cfg);
          if (read.ok !== true) return read;
          const name = typeof args?.name === 'string' ? args.name.trim() : '';
          const tags = stringArray(args?.tags);
          const added = addImage({ dir, bytes: read.bytes, mime: read.mime, name, tags });
          if (added.ok !== true) return fail(added.reason, added.message);
          const stats = libraryStats(dir);
          const warning = limitsWarning(cfg, stats);
          return {
            ok: true,
            duplicate: added.duplicate,
            name: added.name,
            bytes: added.bytes,
            tags: added.tags,
            ...(warning === '' ? {} : { warning }),
          };
        }

        if (action === 'collect') {
          /**
           * 模型决定「这张值得收」时调用：取当前会话媒体目录里最新的一张图。
           *
           * 为什么不让模型传 path：官方插件把入站图片落成 `<hash>_<ts>_<rand>.jpg`，
           * 模型在消息里能看到路径，但转述路径容易错；直接取"最新的那张"更稳，
           * 并用 maxAgeMinutes 防止把十分钟前的旧图当成刚收到的收进来。
           */
          const sourceDir = cfg.collect?.sourceDir;
          if (typeof sourceDir !== 'string' || sourceDir === '') {
            return fail('bad_config', 'collect 需要 collect.sourceDir（QQ 媒体目录）');
          }
          const maxAgeMinutes = Number.isFinite(args?.maxAgeMinutes)
            ? Math.max(1, Math.min(1440, Math.floor(args.maxAgeMinutes)))
            : 10;
          const newest = newestImageIn(sourceDir, maxAgeMinutes * 60 * 1000);
          if (newest === null) {
            return fail('no_recent_image', `\${sourceDir} 里最近 \${maxAgeMinutes} 分钟没有新图片`);
          }
          const bytes = readFileSync(newest.path);
          const name = typeof args?.name === 'string' ? args.name.trim() : '';
          const tags = stringArray(args?.tags);
          const added = addImage({ dir, bytes, name, tags: tags.length > 0 ? tags : ['collected'] });
          if (added.ok !== true) return fail(added.reason, added.message);
          const stats = libraryStats(dir);
          const warning = limitsWarning(cfg, stats);
          return {
            ok: true,
            duplicate: added.duplicate,
            name: added.name,
            bytes: added.bytes,
            tags: added.tags,
            from: newest.path,
            ...(warning === '' ? {} : { warning }),
          };
        }

        if (action === 'tag') {
          const name = typeof args?.name === 'string' ? args.name.trim() : '';
          const tags = stringArray(args?.tags);
          if (name === '') return fail('bad_request', 'tag 需要 name（要打标签的表情包名字）');
          if (tags.length === 0) return fail('bad_request', 'tag 需要非空的 tags 数组');
          const tagged = tagImage(dir, name, tags);
          if (tagged.ok !== true) return fail(tagged.reason, tagged.message);
          return { ok: true, name: tagged.name, tags: tagged.tags };
        }

        if (action === 'remove') {
          const name = typeof args?.name === 'string' ? args.name.trim() : '';
          if (name === '') return fail('bad_request', 'remove 需要 name（要删除的表情包名字）');
          const removed = removeImage(dir, name);
          if (removed.ok !== true) return fail(removed.reason, removed.message);
          return { ok: true, name: removed.name, removedFile: removed.removedFile };
        }

        if (action === 'stats') {
          const stats = libraryStats(dir);
          const warning = limitsWarning(cfg, stats);
          return {
            ok: true,
            total: stats.total,
            bytes: stats.bytes,
            dir: stats.dir,
            ...(warning === '' ? {} : { warning }),
          };
        }

        return fail('bad_action', `不支持的动作「${action}」：只能是 list / add / collect / tag / remove / stats`);
      } catch (error) {
        deps.logger?.warn?.(`[dsh-qq-image] sticker_manage 失败：${describe(error)}`);
        return fail('failed', `表情包操作失败：${describe(error)}`);
      }
    },
  };
}

/** 便于 README/测试引用。 */
export { formatBytes };
