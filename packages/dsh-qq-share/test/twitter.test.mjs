/**
 * fxtwitter 解析：有图片 / 有视频 / 无媒体三种；media.all 与只有 photos 的都要能处理。
 * 全部 mock fetch，不连真网。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createTwitterProvider, normalizePost, normalizeVideo } from '../lib/providers/twitter.js';
import { fxtwitterPayload, recordingFetch, jsonResponse } from './helpers.mjs';

const PHOTO = {
  type: 'photo',
  url: 'https://pbs.twimg.com/media/aaa.jpg?name=orig',
  width: 1200,
  height: 800,
  altText: '一张图',
};

const VIDEO = {
  type: 'video',
  url: 'https://video.twimg.com/ext_tw_video/bbb.mp4?tag=12',
  thumbnail_url: 'https://pbs.twimg.com/thumb.jpg',
  duration: 26.4,
  width: 1280,
  height: 720,
};

test('有图片：media.all 里挑出 photo，宽高/alt 保留', () => {
  const payload = fxtwitterPayload({ media: { all: [PHOTO], photos: [PHOTO], videos: [] } });
  const post = normalizePost(payload);
  assert.equal(post.provider, 'twitter');
  assert.equal(post.statusId, '1234567890');
  assert.equal(post.author.name, 'Alice');
  assert.equal(post.author.screen_name, 'alice');
  assert.equal(post.text, '这是一条测试推文');
  assert.equal(post.media.photos.length, 1);
  assert.equal(post.media.photos[0].url, PHOTO.url);
  assert.equal(post.media.photos[0].width, 1200);
  assert.equal(post.media.photos[0].alt, '一张图');
  assert.equal(post.media.video, null);
});

test('有视频：all 里挑出 video，duration → durationSec', () => {
  const payload = fxtwitterPayload({ media: { all: [PHOTO, VIDEO], photos: [PHOTO], videos: [VIDEO] } });
  const post = normalizePost(payload);
  assert.equal(post.media.video.url, VIDEO.url);
  assert.equal(post.media.video.durationSec, 26.4);
  assert.equal(post.media.video.thumbnail, VIDEO.thumbnail_url);
  assert.equal(post.media.photos.length, 1);
});

test('无媒体：media 是 {} 也不炸', () => {
  const post = normalizePost(fxtwitterPayload({ media: {} }));
  assert.deepEqual(post.media.photos, []);
  assert.equal(post.media.video, null);
});

test('只有 media.photos（没有 all）也能处理', () => {
  const post = normalizePost(fxtwitterPayload({ media: { photos: [PHOTO] } }));
  assert.equal(post.media.photos.length, 1);
  assert.equal(post.media.video, null);
});

test('photos 是空数组但 all 有图：回落到 all（不把图丢掉）', () => {
  const post = normalizePost(fxtwitterPayload({ media: { all: [PHOTO], photos: [] } }));
  assert.equal(post.media.photos.length, 1);
  assert.equal(post.media.photos[0].url, PHOTO.url);
});

test('只有 duration_ms 时不瞎猜单位（durationSec=null）', () => {
  const video = normalizeVideo({ url: 'https://video.twimg.com/a.mp4', duration_ms: 26400 });
  assert.equal(video.durationSec, null);
});

test('只有 media.videos（没有 all）也能处理；缺 duration 时 durationSec=null', () => {
  const post = normalizePost(fxtwitterPayload({ media: { videos: [{ ...VIDEO, duration: undefined }] } }));
  assert.equal(post.media.video.url, VIDEO.url);
  assert.equal(post.media.video.durationSec, null);
});

test('防御性：数组里混进 null/无 url/非对象都不影响其它条目', () => {
  const post = normalizePost(fxtwitterPayload({
    media: { all: [null, {}, { type: 'photo', url: '' }, PHOTO, 'junk', { ...VIDEO, url: undefined }] },
  }));
  assert.equal(post.media.photos.length, 1);
  assert.equal(post.media.video, null);
});

test('防御性：media 是 null / 数组也不炸', () => {
  assert.equal(normalizePost(fxtwitterPayload({ media: null })).media.photos.length, 0);
  assert.equal(normalizePost(fxtwitterPayload({ media: [] })).media.video, null);
});

test('缺 stats 字段：只保留有的，不补 0', () => {
  const payload = fxtwitterPayload();
  delete payload.status.likes;
  delete payload.status.views;
  const post = normalizePost(payload);
  assert.deepEqual(Object.keys(post.stats).sort(), ['replies', 'reposts'].sort());
});

test('非 200 / 没有 status：normalizePost 返回 null', () => {
  assert.equal(normalizePost({ code: 404 }), null);
  assert.equal(normalizePost({ code: 200 }), null);
  assert.equal(normalizePost(null), null);
  assert.equal(normalizePost('junk'), null);
});

test('fetchPost：请求 api.fxtwitter.com/2/status/<id> 并归一化', async () => {
  const fetchImpl = recordingFetch(() => jsonResponse(fxtwitterPayload({ media: { all: [PHOTO, VIDEO] } })));
  const provider = createTwitterProvider({ fetchImpl });
  const post = await provider.fetchPost('1234567890', { timeoutMs: 5000 });
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(fetchImpl.calls[0].url, 'https://api.fxtwitter.com/2/status/1234567890');
  assert.equal(fetchImpl.calls[0].init.method, 'GET');
  assert.ok(fetchImpl.calls[0].init.signal, '必须带超时/取消信号');
  assert.equal(post.media.photos.length, 1);
  assert.equal(post.media.video.durationSec, 26.4);
});

test('fetchPost：HTTP 失败 / 非法 JSON / 响应无内容都要 throw（由工具转 fetch_failed）', async () => {
  const cases = [
    recordingFetch(() => jsonResponse({ message: 'nope' }, { status: 502 })),
    recordingFetch(() => ({ ok: true, status: 200, json: async () => { throw new Error('not json'); } })),
    recordingFetch(() => jsonResponse({ code: 200 })),
    recordingFetch(() => jsonResponse({ code: 404, message: 'not found' })),
  ];
  for (const fetchImpl of cases) {
    const provider = createTwitterProvider({ fetchImpl });
    await assert.rejects(() => provider.fetchPost('1'), /失败|没有|JSON/);
  }
});

test('fetchPost：非法 status id 不请求网络', async () => {
  const fetchImpl = recordingFetch(() => jsonResponse({}));
  const provider = createTwitterProvider({ fetchImpl });
  await assert.rejects(() => provider.fetchPost('abc'), /非法/);
  assert.equal(fetchImpl.calls.length, 0);
});
