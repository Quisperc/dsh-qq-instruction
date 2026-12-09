/**
 * 自动收图：首次只建基线、新增图入库、cooldown 限频、sha256 去重、非图片忽略。
 *
 * 用假时钟控制 cooldown；目录用 mkdtemp 临时目录，不碰真实媒体目录。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { createCollector } from '../lib/collect.js';
import { readIndex } from '../lib/library.js';
import { makeCfg, pngBytes, tempDir } from './helpers.mjs';

function setup() {
  const root = tempDir('dsh-qq-image-collect-');
  const sourceDir = path.join(root, 'media');
  const stickerDir = path.join(root, 'stickers');
  fs.mkdirSync(sourceDir, { recursive: true });

  let clock = 1_000_000;
  const cfg = makeCfg({ stickerDir, collect: { enabled: true, sourceDir, cooldownSec: 10 } });
  const collector = createCollector({
    getConfig: () => cfg,
    now: () => clock,
    logger: { warn() {}, info() {} },
  });
  return {
    root,
    sourceDir,
    stickerDir,
    cfg,
    collector,
    advance(ms) {
      clock += ms;
    },
  };
}

test('首次 scan 只建基线：历史图不导入', () => {
  const s = setup();
  fs.writeFileSync(path.join(s.sourceDir, 'old.png'), pngBytes('old'));
  fs.writeFileSync(path.join(s.sourceDir, 'notes.txt'), '不是图片');

  const first = s.collector.scan();

  assert.equal(first.ok, true);
  assert.equal(first.imported, 0);
  assert.equal(first.baseline, 1, '只统计图片文件，txt 不算');
  assert.equal(readIndex(s.stickerDir).items && Object.keys(readIndex(s.stickerDir).items).length, 0);
});

test('新增图入库（tag 含 auto）；cooldown 挡住第二次，冷却后自动补上', () => {
  const s = setup();
  s.collector.scan(); // 基线（空目录）

  fs.writeFileSync(path.join(s.sourceDir, 'new1.png'), pngBytes('new1'));
  const second = s.collector.scan();
  assert.equal(second.imported, 1);
  assert.equal(second.scanned, 1);

  const items = Object.values(readIndex(s.stickerDir).items);
  assert.equal(items.length, 1);
  assert.ok(items[0].tags.includes('auto'));

  // 同一时钟内又来一张：被 cooldown 挡掉，但会留给下一轮重试。
  fs.writeFileSync(path.join(s.sourceDir, 'new2.png'), pngBytes('new2'));
  const third = s.collector.scan();
  assert.equal(third.imported, 0);
  assert.equal(third.results[0].reason, 'cooldown');
  assert.equal(s.collector.stats.skipped, 1);

  s.advance(11_000);
  const fourth = s.collector.scan();
  assert.equal(fourth.imported, 1, '冷却结束后应补上被挡掉的那张');
  assert.equal(fourth.results[0].file, 'new2.png');
  assert.equal(Object.keys(readIndex(s.stickerDir).items).length, 2);
});

test('同字节转发：sha256 去重，只入一份（stats.duplicates 增加）', () => {
  const s = setup();
  s.collector.scan();

  const bytes = pngBytes('same-sticker');
  fs.writeFileSync(path.join(s.sourceDir, 'a.png'), bytes);
  assert.equal(s.collector.scan().imported, 1);

  s.advance(11_000);
  fs.writeFileSync(path.join(s.sourceDir, 'a-copy.png'), bytes);
  const duplicateScan = s.collector.scan();

  assert.equal(duplicateScan.imported, 0);
  assert.equal(duplicateScan.results[0].duplicate, true);
  assert.equal(s.collector.stats.duplicates, 1);
  assert.equal(Object.keys(readIndex(s.stickerDir).items).length, 1);
});

test('目录不存在 / 自动收图关闭：安全返回，不抛', () => {
  const s = setup();
  const cfg = makeCfg({
    stickerDir: s.stickerDir,
    collect: { enabled: true, sourceDir: path.join(s.root, 'not-there'), cooldownSec: 10 },
  });
  const missing = createCollector({ getConfig: () => cfg, now: () => 1, logger: {} });
  assert.deepEqual(missing.scan(), { ok: true, imported: 0, missingDir: true });

  const disabled = createCollector({
    getConfig: () => makeCfg({ stickerDir: s.stickerDir, collect: { enabled: false } }),
    now: () => 1,
    logger: {},
  });
  assert.equal(disabled.scan().enabled, false);
});
