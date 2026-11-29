import { test } from 'node:test';
import assert from 'node:assert/strict';
import { endAtFor, remainSeconds } from '../web/js/core/focus.js';

test('endAtFor：结束时间戳 = 起点 + 总秒数，非负钳制', () => {
  const t0 = 1_000_000_000_000;
  assert.equal(endAtFor(25 * 60, t0), t0 + 25 * 60 * 1000);
  assert.equal(endAtFor(0, t0), t0);
  assert.equal(endAtFor(-5, t0), t0);
});

test('remainSeconds：按墙钟重算剩余，后台丢拍后仍按时间戳校正', () => {
  const t0 = 1_000_000_000_000;
  const end = endAtFor(100, t0); // 100 秒
  assert.equal(remainSeconds(end, t0), 100);
  // 模拟后台 30 秒未触发 tick：剩余仍应为 70，而不是递减后的 99
  assert.equal(remainSeconds(end, t0 + 30_000), 70);
  // 到点后钳制为 0
  assert.equal(remainSeconds(end, t0 + 100_000), 0);
  assert.equal(remainSeconds(end, t0 + 130_000), 0);
});

test('remainSeconds：空时间戳返回 0，不抛错', () => {
  assert.equal(remainSeconds(0, 1_000), 0);
  assert.equal(remainSeconds(null, 1_000), 0);
});
