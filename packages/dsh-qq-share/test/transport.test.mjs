/**
 * 发送 payload：markdown / 上传 / 发媒体的请求体与路径必须与协议逐字一致。
 * token 缓存与 401 重取也在这一层验证。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { readConfig } from '../lib/config.js';
import { createTransport, FILE_TYPE, messagePath, filesPath, QqApiError } from '../lib/transport.js';
import { jsonResponse, recordingFetch } from './helpers.mjs';

const CFG = readConfig({ appId: '102049577', appSecret: 'secret', timeoutMs: 5000 });
const C2C = { kind: 'c2c', openid: 'C0D9D9A1' };
const GROUP = { kind: 'group', openid: '6E6EC68B' };

/** 标准假后端：token → 成功；按 URL 分发。 */
function backend(overrides = {}) {
  return recordingFetch((url) => {
    if (url.includes('getAppAccessToken')) {
      return jsonResponse({ access_token: overrides.token ?? 'tok-1', expires_in: 7200 });
    }
    if (url.includes('/files')) {
      return jsonResponse({ file_info: overrides.fileInfo ?? 'FILE_INFO_1' });
    }
    return jsonResponse({ id: overrides.messageId ?? 'MSG_1' });
  });
}

test('markdown 请求体是 {msg_type:2, markdown:{content}}，路径按 c2c', async () => {
  const fetchImpl = backend();
  const transport = createTransport({ fetchImpl });
  const result = await transport.sendMarkdown(CFG, C2C, '**Alice**\n正文');

  assert.equal(result.messageId, 'MSG_1');
  const call = fetchImpl.calls[1];
  assert.equal(call.url, 'https://api.sgroup.qq.com/v2/users/C0D9D9A1/messages');
  assert.equal(call.init.method, 'POST');
  assert.equal(call.init.headers.authorization, 'QQBot tok-1');
  assert.equal(call.init.headers['content-type'], 'application/json');
  assert.ok(call.init.signal, '必须带超时信号');
  assert.deepEqual(call.body, { msg_type: 2, markdown: { content: '**Alice**\n正文' } });
});

test('群聊路径是 /v2/groups/{openid}/messages', async () => {
  const fetchImpl = backend();
  const transport = createTransport({ fetchImpl });
  await transport.sendMarkdown(CFG, GROUP, 'hi');
  assert.equal(fetchImpl.calls[1].url, 'https://api.sgroup.qq.com/v2/groups/6E6EC68B/messages');
  assert.equal(messagePath(GROUP), '/v2/groups/6E6EC68B/messages');
  assert.equal(filesPath(GROUP), '/v2/groups/6E6EC68B/files');
});

test('上传图片：file_type=1、srv_send_msg=false、file_data 是 base64', async () => {
  const fetchImpl = backend({ fileInfo: 'FI_IMG' });
  const transport = createTransport({ fetchImpl });
  const bytes = Buffer.from('fake-image-bytes');
  const fileInfo = await transport.uploadMedia(CFG, C2C, FILE_TYPE.image, bytes);

  assert.equal(fileInfo, 'FI_IMG');
  const call = fetchImpl.calls[1];
  assert.equal(call.url, 'https://api.sgroup.qq.com/v2/users/C0D9D9A1/files');
  assert.deepEqual(call.body, {
    file_type: 1,
    file_data: bytes.toString('base64'),
    srv_send_msg: false,
  });
});

test('上传视频：file_type=2', async () => {
  const fetchImpl = backend();
  const transport = createTransport({ fetchImpl });
  await transport.uploadMedia(CFG, GROUP, FILE_TYPE.video, Buffer.from('v'));
  assert.equal(fetchImpl.calls[1].body.file_type, 2);
  assert.equal(fetchImpl.calls[1].body.srv_send_msg, false);
});

test('发媒体：{msg_type:7, media:{file_info}}', async () => {
  const fetchImpl = backend({ messageId: 'MEDIA_MSG' });
  const transport = createTransport({ fetchImpl });
  const result = await transport.sendMedia(CFG, C2C, 'FILE_INFO_1');

  assert.equal(result.messageId, 'MEDIA_MSG');
  assert.deepEqual(fetchImpl.calls[1].body, { msg_type: 7, media: { file_info: 'FILE_INFO_1' } });
});

test('token 缓存：多个请求只换一次 token', async () => {
  const fetchImpl = backend();
  const transport = createTransport({ fetchImpl });
  await transport.sendMarkdown(CFG, C2C, 'a');
  await transport.sendMarkdown(CFG, C2C, 'b');
  const tokenCalls = fetchImpl.calls.filter((call) => call.url.includes('getAppAccessToken'));
  assert.equal(tokenCalls.length, 1);
  assert.deepEqual(tokenCalls[0].body, { appId: '102049577', clientSecret: 'secret' });
});

test('401：强制重取一次 token 后重试，成功', async () => {
  let apiCalls = 0;
  let tokenCalls = 0;
  const fetchImpl = recordingFetch((url) => {
    if (url.includes('getAppAccessToken')) {
      tokenCalls += 1;
      return jsonResponse({ access_token: `tok-${tokenCalls}`, expires_in: 7200 });
    }
    apiCalls += 1;
    return apiCalls === 1 ? jsonResponse({ code: 401 }, { status: 401 }) : jsonResponse({ id: 'MSG_OK' });
  });
  const transport = createTransport({ fetchImpl });
  const result = await transport.sendMarkdown(CFG, C2C, 'hi');

  assert.equal(result.messageId, 'MSG_OK');
  assert.equal(tokenCalls, 2, '401 后必须重取 token');
  const last = fetchImpl.calls[fetchImpl.calls.length - 1];
  assert.equal(last.init.headers.authorization, 'QQBot tok-2');
});

test('平台错误：抛出 QqApiError，带 HTTP 状态与 code（工具层转 send_failed）', async () => {
  const fetchImpl = recordingFetch((url) => (url.includes('getAppAccessToken')
    ? jsonResponse({ access_token: 'tok', expires_in: 7200 })
    : jsonResponse({ code: 40034141, message: 'invalid media' }, { status: 400 })));
  const transport = createTransport({ fetchImpl });
  await assert.rejects(
    () => transport.sendMedia(CFG, C2C, 'FI'),
    (error) => {
      assert.ok(error instanceof QqApiError);
      assert.equal(error.status, 400);
      assert.equal(error.code, 40034141);
      assert.match(error.message, /40034141/);
      return true;
    },
  );
});

test('缺凭据：transport 自己也会拒绝（不静默用别的身份）', async () => {
  const fetchImpl = backend();
  const transport = createTransport({ fetchImpl });
  await assert.rejects(
    () => transport.sendMarkdown(readConfig({}), C2C, 'hi'),
    (error) => error instanceof QqApiError && error.code === 'missing_credentials',
  );
  assert.equal(fetchImpl.calls.length, 0);
});

test('上传响应缺 file_info：抛错（否则下一条会发空媒体）', async () => {
  const fetchImpl = recordingFetch((url) => (url.includes('getAppAccessToken')
    ? jsonResponse({ access_token: 'tok', expires_in: 7200 })
    : jsonResponse({ file_uuid: 'x' })));
  const transport = createTransport({ fetchImpl });
  await assert.rejects(() => transport.uploadMedia(CFG, C2C, FILE_TYPE.image, Buffer.from('x')), /file_info/);
});
