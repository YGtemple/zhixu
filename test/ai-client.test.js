import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAiClient, sseLinesToDelta } from '../web/js/ai/client.js';
import { todayStr } from '../web/js/core/date.js';

function baseConfig(over = {}) {
  return {
    url: 'https://example.test/chat', key: 'test-key', model: 'm',
    temperature: 0.4, maxTokens: 2048, stream: false,
    dailyLimit: 100, sessionLimit: 30, usedToday: 0, usedSession: 0, dateStamp: todayStr(),
    ...over
  };
}

function makeClient(config, fetchImpl) {
  let bumped = 0;
  const client = createAiClient({
    getConfig: () => config,
    bumpQuota: () => { bumped += 1; },
    fetchImpl
  });
  return { client, getBumped: () => bumped };
}

const okRes = (content) => ({
  ok: true,
  status: 200,
  json: async () => ({ choices: [{ message: { content } }] }),
  text: async () => content
});

test('未配置 URL/Key 时 chat 抛 NO_CONFIG，不发请求', async () => {
  let called = false;
  const { client } = makeClient(baseConfig({ url: '', key: '' }), async () => { called = true; return okRes('x'); });
  await assert.rejects(() => client.chat([{ role: 'user', content: 'hi' }]), (e) => e.code === 'NO_CONFIG');
  assert.equal(called, false);
});

test('HTTP 非 2xx 抛 HTTP 并带状态码', async () => {
  const { client } = makeClient(baseConfig(), async () => ({ ok: false, status: 500, text: async () => 'err' }));
  await assert.rejects(() => client.chat([{ role: 'user', content: 'hi' }]), (e) => e.code === 'HTTP' && /500/.test(e.message));
});

test('fetch 抛错归类为 NETWORK', async () => {
  const { client } = makeClient(baseConfig(), async () => { throw new Error('connection refused'); });
  await assert.rejects(() => client.chat([{ role: 'user', content: 'hi' }]), (e) => e.code === 'NETWORK');
});

test('响应不是合法 JSON 抛 PARSE', async () => {
  const { client } = makeClient(baseConfig(), async () => ({ ok: true, status: 200, json: async () => { throw new Error('bad json'); } }));
  await assert.rejects(() => client.chat([{ role: 'user', content: 'hi' }]), (e) => e.code === 'PARSE');
});

test('内容为空抛 PARSE，不伪造结果', async () => {
  const { client } = makeClient(baseConfig(), async () => okRes('   '));
  await assert.rejects(() => client.chat([{ role: 'user', content: 'hi' }]), (e) => e.code === 'PARSE');
});

test('超过自设每日上限抛 QUOTA，不发请求', async () => {
  let called = false;
  const { client } = makeClient(baseConfig({ dailyLimit: 1, usedToday: 1 }), async () => { called = true; return okRes('x'); });
  await assert.rejects(() => client.chat([{ role: 'user', content: 'hi' }]), (e) => e.code === 'QUOTA');
  assert.equal(called, false);
});

test('非流式成功返回模型文本并计入配额', async () => {
  const { client, getBumped } = makeClient(baseConfig(), async () => okRes('{"tasks":[]}'));
  const out = await client.chat([{ role: 'user', content: 'hi' }], { json: true });
  assert.equal(out, '{"tasks":[]}');
  assert.equal(getBumped(), 1);
});

test('extractJSON 抽取对象；无 JSON 返回 null', () => {
  const { client } = makeClient(baseConfig(), async () => okRes('x'));
  assert.deepEqual(client.extractJSON('前缀 {"a": 1} 后缀'), { a: 1 });
  assert.equal(client.extractJSON('没有对象'), null);
  assert.equal(client.extractJSON(''), null);
});

test('testConnection：未配置返回失败；成功返回 ok', async () => {
  const noCfg = makeClient(baseConfig({ url: '', key: '' }), async () => okRes('x'));
  const r1 = await noCfg.client.testConnection();
  assert.equal(r1.ok, false);
  const ok = makeClient(baseConfig(), async () => okRes('x'));
  const r2 = await ok.client.testConnection();
  assert.equal(r2.ok, true);
  assert.equal(r2.status, 200);
});

function streamRes(chunks) {
  let i = 0;
  return {
    ok: true,
    status: 200,
    body: {
      getReader() {
        return { read: async () => (i < chunks.length ? { value: new TextEncoder().encode(chunks[i++]), done: false } : { done: true }) };
      }
    },
    text: async () => ''
  };
}

test('SSE 流式：跨分片累计 delta 文本，onToken 收到中间结果', async () => {
  const chunks = [
    'data: {"choices":[{"delta":{"content":"你好"}}]}\n',
    'data: {"choices":[{"delta":{"content":"，世界"}}]}\n',
    'data: [DONE]\n'
  ];
  let tokens = [];
  const { client } = makeClient(baseConfig({ stream: true }), async () => streamRes(chunks));
  const out = await client.chat([{ role: 'user', content: 'hi' }], { onToken: (t) => tokens.push(t) });
  assert.equal(out, '你好，世界');
  assert.ok(tokens.length >= 1);
  assert.equal(tokens[tokens.length - 1], '你好，世界');
});

test('SSE：非法 JSON 分片跳过，message.content 形态兼容，空 choices 不产出文本', async () => {
  const chunks = [
    'data: {"choices":[{"message":{"content":"旧形态文本"}}]}\n',
    'data: {broken json}\n',
    'data: {"choices":[]}\n',
    'data: [DONE]\n'
  ];
  const { client } = makeClient(baseConfig({ stream: true }), async () => streamRes(chunks));
  const out = await client.chat([{ role: 'user', content: 'hi' }]);
  assert.equal(out, '旧形态文本');
});

test('sseLinesToDelta 纯函数：空行/[DONE]/非 data 行忽略，多段拼接', () => {
  const lines = [
    ': 注释行',
    'data: {"choices":[{"delta":{"content":"A"}}]}',
    'data: {"choices":[{"delta":{"content":"B"}}]}',
    'data: [DONE]'
  ];
  assert.equal(sseLinesToDelta(lines), 'AB');
  assert.equal(sseLinesToDelta([]), '');
  assert.equal(sseLinesToDelta(['data: [DONE]']), '');
});

test('SSE 流结束后内容仍为空抛 PARSE，不伪造结果', async () => {
  const { client } = makeClient(baseConfig({ stream: true }), async () => streamRes(['data: {"choices":[{"delta":{"content":""}}]}\n', 'data: [DONE]\n']));
  await assert.rejects(() => client.chat([{ role: 'user', content: 'hi' }]), (e) => e.code === 'PARSE');
});
