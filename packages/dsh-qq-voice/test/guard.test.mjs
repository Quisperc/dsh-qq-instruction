/**
 * 节流测试：条数与冷却必须在**合成之前**生效。
 *
 * 身份判定（parseSpeaker / checkOwner）已随协议迁移整体删除——
 * 准入交给官方插件的 OpenID 白名单，本插件不再解析消息头。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { createThrottle } from '../lib/guard.js';

