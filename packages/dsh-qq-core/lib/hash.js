/**
 * 文件指纹：图库去重与"同一张图不重复入库"的唯一依据。
 *
 * 为什么用 sha256 而不是文件名/大小：群里转发的同一张表情包文件名每次都变，
 * 但字节一致；而"大小相同"误判率高。sha256 是唯一稳的判据。
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

/** @param {Uint8Array|Buffer} bytes */
export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** @param {string} filePath */
export async function hashFile(filePath) {
  const bytes = await readFile(filePath);
  return sha256Hex(bytes);
}
