import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, highlight, safeUrl, markdownLite } from '../web/js/core/escape.js';

test('escapeHtml 转义 & < > " \' 五个危险字符', () => {
  assert.equal(escapeHtml('<img src="x" onerror=\'alert(1)\'>'),
    '&lt;img src=&quot;x&quot; onerror=&#39;alert(1)&#39;&gt;');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(undefined), '');
  assert.equal(escapeHtml(123), '123');
});

test('escapeHtml 不引入额外标签，输出中无原始尖括号成对落地', () => {
  const out = escapeHtml('<script>alert(1)</script>');
  assert.ok(!/<script>/i.test(out));
  assert.match(out, /&lt;script&gt;/i);
});

test('highlight：先整体转义，再对安全文本包裹 <mark>，不注入原始标签', () => {
  const out = highlight('提交 <b>报告</b>', '报告');
  assert.match(out, /<mark>报告<\/mark>/);
  assert.ok(!out.includes('<b>'));
  assert.ok(out.includes('&lt;b&gt;'));
});

test('highlight：空查询返回转义文本；查询含正则特殊字符不抛错', () => {
  assert.equal(highlight('a.b+c'), escapeHtml('a.b+c'));
  const out = highlight('foo bar (baz)', '(baz');
  assert.match(out, /<mark>/);
});

test('safeUrl：放行 http/https，拒绝伪协议与相对地址', () => {
  assert.equal(safeUrl('https://example.com/a'), 'https://example.com/a');
  assert.equal(safeUrl('http://example.com/'), 'http://example.com/');
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl('data:text/html,x'), null);
  assert.equal(safeUrl('//example.com'), null);
  assert.equal(safeUrl('/path/x'), null);
  assert.equal(safeUrl(''), null);
  assert.equal(safeUrl(null), null);
  assert.equal(safeUrl(undefined), null);
});

test('safeUrl：拒绝引号、尖括号、反引号与已转义实体', () => {
  assert.equal(safeUrl('https://example.com/?a="b'), null);
  assert.equal(safeUrl("https://example.com/?a='b"), null);
  assert.equal(safeUrl('https://example.com/<x>'), null);
  assert.equal(safeUrl('https://example.com/`x`'), null);
  assert.equal(safeUrl('https://example.com/?a=&lt;b'), null);
  assert.equal(safeUrl('https://example.com/?a=&quot;b'), null);
  assert.equal(safeUrl('https://example.com/?a=&#39;b'), null);
});

test('markdownLite：合法链接保留并加 rel=noopener，非法链接回落为纯文本', () => {
  const ok = markdownLite('[官网](https://example.com)');
  assert.match(ok, /<a href="https:\/\/example\.com" target="_blank" rel="noopener noreferrer">官网<\/a>/);
  const bad = markdownLite('[点我](javascript:alert(1))');
  assert.ok(!bad.includes('<a '));
  assert.match(bad, /点我/);
});

test('markdownLite：链接中的引号/尖括号不进入 href，裸 HTML 被转义', () => {
  const inject = markdownLite('[x](https://example.com/?a="onclick="x)');
  assert.ok(!inject.includes('onclick'));
  const raw = markdownLite('<img src=x onerror=alert(1)>');
  assert.ok(!raw.includes('<img'));
  assert.match(raw, /&lt;img/);
});

test('markdownLite：无序列表转 <li>，其余符号保持转义文本', () => {
  const out = markdownLite('- 买牛奶\n- 鸡蛋 & 面包');
  assert.match(out, /<ul><li>买牛奶<\/li><\/ul>/);
  assert.match(out, /鸡蛋 &amp; 面包/);
});
