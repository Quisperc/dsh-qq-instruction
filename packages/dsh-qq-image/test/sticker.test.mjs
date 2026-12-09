/**
 * 表情包库：add → 去重 → tag 累加 → list 按 tag 筛 → remove；
 * 以及索引损坏自愈、名字冲突后缀、软上限只警告不删。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  addImage,
  indexPath,
  libraryStats,
  listImages,
  readIndex,
  removeImage,
  tagImage,
} from '../lib/library.js';
import { createStickerTool } from '../lib/tools/sticker.js';
import { makeCfg, pngBytes, tempDir } from './helpers.mjs';

test('图库主流程：add → 同字节去重 → tag 累加 → list 按 tag 筛 → remove 删文件与索引', () => {
  const dir = tempDir('dsh-qq-image-lib-');
  const bytes = pngBytes('same-bytes');

  const first = addImage({ dir, bytes, name: '开心', tags: ['happy'] });
  assert.equal(first.ok, true);
  assert.equal(first.duplicate, false);
  assert.equal(first.name, '开心');

  const fromIndex = readIndex(dir).items[first.hash];
  assert.deepEqual(fromIndex.tags, ['happy']);
  assert.equal(fs.existsSync(path.join(dir, '开心.png')), true, '魔数是 PNG，扩展名应为 png');

  // 同字节第二次：duplicate，不落第二份。
  const second = addImage({ dir, bytes, name: '另一个名字', tags: ['其它'] });
  assert.equal(second.ok, true);
  assert.equal(second.duplicate, true);
  assert.equal(second.name, '开心', '重复入库返回已有名字');
  assert.equal(Object.keys(readIndex(dir).items).length, 1);

  // 标签累加 + 去重。
  const tagged = tagImage(dir, '开心', ['happy', '猫', '猫']);
  assert.equal(tagged.ok, true);
  assert.deepEqual(tagged.tags, ['happy', '猫']);
  assert.deepEqual(readIndex(dir).items[first.hash].tags, ['happy', '猫']);

  const filtered = listImages(dir, { tag: '猫' });
  assert.equal(filtered.total, 1);
  assert.equal(filtered.items[0].name, '开心');
  assert.deepEqual(filtered.items[0].tags, ['happy', '猫']);

  const all = listImages(dir, {});
  assert.equal(all.total, 1);

  const removed = removeImage(dir, '开心');
  assert.equal(removed.ok, true);
  assert.equal(removed.removedFile, true);
  assert.equal(listImages(dir, {}).total, 0);
  assert.deepEqual(fs.readdirSync(dir), ['index.json'], '删除后只剩索引文件');

  const missing = removeImage(dir, '开心');
  assert.equal(missing.ok, false);
  assert.equal(missing.reason, 'not_found');
});

test('名字冲突：不同字节同名 → 自动加 -2 后缀', () => {
  const dir = tempDir('dsh-qq-image-lib-name-');
  const one = addImage({ dir, bytes: pngBytes('one'), name: '猫' });
  const two = addImage({ dir, bytes: pngBytes('two'), name: '猫' });

  assert.equal(one.ok, true);
  assert.equal(two.ok, true);
  assert.equal(two.name, '猫-2', '第二个应拿到 -2 后缀');
  assert.notEqual(two.name, one.name);
  assert.ok(fs.existsSync(path.join(dir, '猫-2.png')));
});

test('索引损坏（非法 JSON）：自愈为空索引且不崩，之后还能继续 add', () => {
  const dir = tempDir('dsh-qq-image-lib-corrupt-');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(indexPath(dir), '{ 这不是 JSON');

  const index = readIndex(dir);
  assert.equal(index.version, 1);
  assert.deepEqual(index.items, {});

  // 自愈：文件被覆盖成合法空索引。
  const healed = JSON.parse(fs.readFileSync(indexPath(dir), 'utf8'));
  assert.deepEqual(healed.items, {});

  const added = addImage({ dir, bytes: pngBytes('after-heal'), name: '恢复' });
  assert.equal(added.ok, true);
  assert.equal(listImages(dir, {}).total, 1);
});

test('软上限：超 stickerMaxFiles 只返回 warning，不删文件', () => {
  const dir = tempDir('dsh-qq-image-lib-limit-');
  const cfg = makeCfg({ stickerDir: dir, stickerMaxFiles: 1 });
  const tool = createStickerTool({ getConfig: () => cfg });

  addImage({ dir, bytes: pngBytes('limit-1'), name: '图一' });
  addImage({ dir, bytes: pngBytes('limit-2'), name: '图二' });

  return Promise.all([
    tool.execute({ action: 'list' }),
    tool.execute({ action: 'stats' }),
  ]).then(([listed, stats]) => {
    assert.equal(listed.ok, true);
    assert.equal(listed.total, 2);
    assert.equal(typeof listed.warning, 'string');
    assert.match(listed.warning, /软上限/);

    assert.equal(stats.ok, true);
    assert.equal(stats.total, 2);
    assert.equal(typeof stats.warning, 'string');

    const files = fs.readdirSync(dir).filter((name) => name.endsWith('.png'));
    assert.equal(files.length, 2, '只警告，绝不静默删文件');
  });
});

test('sticker_manage 工具：add → 去重 → tag → list → stats → remove', async () => {
  const root = tempDir('dsh-qq-image-tool-');
  const cfg = makeCfg({ stickerDir: path.join(root, 'stickers') });
  const tool = createStickerTool({ getConfig: () => cfg });

  const filePath = path.join(root, 'tool.png');
  fs.writeFileSync(filePath, pngBytes('tool-add'));

  const added = await tool.execute({ action: 'add', path: filePath, name: '工具图', tags: ['工具'] });
  assert.equal(added.ok, true);
  assert.equal(added.duplicate, false);
  assert.equal(added.name, '工具图');
  assert.deepEqual(added.tags, ['工具']);

  const duplicated = await tool.execute({ action: 'add', path: filePath });
  assert.equal(duplicated.ok, true);
  assert.equal(duplicated.duplicate, true);
  assert.equal(duplicated.name, '工具图');

  const tagged = await tool.execute({ action: 'tag', name: '工具图', tags: ['工具', '新标签'] });
  assert.equal(tagged.ok, true);
  assert.deepEqual(tagged.tags, ['工具', '新标签']);

  const listed = await tool.execute({ action: 'list', tag: '新标签' });
  assert.equal(listed.ok, true);
  assert.equal(listed.total, 1);
  assert.equal(listed.items[0].name, '工具图');
  assert.equal(listed.items[0].bytes, pngBytes('tool-add').length);
  assert.equal(typeof listed.items[0].addedAt, 'string');

  const stats = await tool.execute({ action: 'stats' });
  assert.equal(stats.ok, true);
  assert.equal(stats.total, 1);
  assert.equal(stats.bytes, pngBytes('tool-add').length);
  assert.equal(stats.dir, cfg.stickerDir);

  const removed = await tool.execute({ action: 'remove', name: '工具图' });
  assert.equal(removed.ok, true);
  assert.equal(removed.removedFile, true);
  assert.equal(libraryStats(cfg.stickerDir).total, 0);

  const bad = await tool.execute({ action: '不存在' });
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, 'bad_action');
});

test('collect：取媒体目录最新图片入库，过期的收不到', async () => {
  const { mkdtempSync, writeFileSync, utimesSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { newestImageIn } = await import('../lib/tools/sticker.js');
  const media = mkdtempSync(join(tmpdir(), 'qqimg-media-'));
  const old = join(media, 'old.png');
  const fresh = join(media, 'fresh.png');
  writeFileSync(old, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1]));
  writeFileSync(fresh, Buffer.from([0x89, 0x50, 0x4e, 0x47, 2]));
  // 把 old 改成 1 小时前
  const past = new Date(Date.now() - 3600_000);
  utimesSync(old, past, past);

  const hit = newestImageIn(media, 10 * 60 * 1000);
  assert.equal(hit.path, fresh, '应收最新且未过期的那张');
  // 删掉刚写的新图后，只剩一小时前那张 → 10 分钟窗口应返回 null
  const { rmSync } = await import('node:fs');
  rmSync(fresh, { force: true });
  assert.equal(newestImageIn(media, 10 * 60 * 1000), null, '过期图片不该被收');
});
