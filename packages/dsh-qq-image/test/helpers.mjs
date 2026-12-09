/**
 * 测试共用小工具：临时目录、假配置、假 transport、假图片字节。
 *
 * 所有单测都不连真网、不碰真实 QQ：谁要发请求，就把 fetch / download / generate
 * 的假实现传进去；谁要落盘，就用 mkdtemp 的临时目录。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** @param {string} prefix @returns {string} */
export function tempDir(prefix = 'dsh-qq-image-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/**
 * 造一段「看起来像 PNG」的字节（PNG 魔数 + 可区分的 payload）。
 *
 * 图库扩展名推断会看魔数；测试只需要字节可区分、能触发 sha256 去重即可。
 *
 * @param {string} tag
 * @returns {Buffer}
 */
export function pngBytes(tag = 'x') {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(String(tag)),
  ]);
}

/**
 * 造一个 JSON 响应（够 fetch 的接口用：ok/status/json/text）。
 *
 * @param {unknown} body
 * @param {{status?: number, headers?: Record<string, string>}} [options]
 */
export function jsonResponse(body, options = {}) {
  const status = options.status ?? 200;
  const headers = options.headers ?? { 'content-type': 'application/json' };
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[String(name).toLowerCase()] ?? null },
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

/**
 * 一份完整的配置对象（工具层直接用，不经过 schemastery）。
 *
 * @param {Record<string, any>} [overrides]
 */
export function makeCfg(overrides = {}) {
  const base = {
    enabled: true,
    appId: 'app-1',
    appSecret: 'secret-1',
    timeoutMs: 2000,
    maxImageMB: 10,
    stickerDir: path.join(tempDir('dsh-qq-image-default-'), 'stickers'),
    stickerMaxFiles: 500,
    stickerMaxMB: 200,
    collect: { enabled: true, sourceDir: '/nonexistent', cooldownSec: 10 },
    gen: {
      provider: 'ark',
      baseUrl: 'https://ark.test/api/v3',
      model: 'doubao-seedream-test',
      apiKey: 'gen-key',
      size: '1024x1024',
    },
  };
  const merged = { ...base, ...overrides };
  merged.collect = { ...base.collect, ...(overrides.collect ?? {}) };
  merged.gen = { ...base.gen, ...(overrides.gen ?? {}) };
  return merged;
}

/**
 * 记录调用的假 transport。
 *
 * @param {{uploadError?: Error, sendError?: Error}} [options]
 */
export function fakeTransport(options = {}) {
  const calls = { markdown: [], upload: [], media: [] };
  return {
    calls,
    async sendMarkdown(cfg, peer, content) {
      calls.markdown.push({ cfg, peer, content });
      return { messageId: 'msg-markdown', raw: {} };
    },
    async uploadMedia(cfg, peer, fileType, bytes) {
      calls.upload.push({ cfg, peer, fileType, bytes });
      if (options.uploadError !== undefined) throw options.uploadError;
      return 'FILE_INFO_1';
    },
    async sendMedia(cfg, peer, fileInfo) {
      calls.media.push({ cfg, peer, fileInfo });
      if (options.sendError !== undefined) throw options.sendError;
      return { messageId: 'msg-image-1', raw: {} };
    },
  };
}

/**
 * 一个能反查出 QQ peer 的假会话 id。
 */
export const SESSION_ID = 'session-test-0001';
export const PEER = Object.freeze({ kind: 'c2c', openid: 'OPENID_1', appId: 'app-1' });
