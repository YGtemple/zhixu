import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCSV, csvToTasks, tasksToCSV, parseBackupJSON, buildBackup,
  tasksToICS, tasksToMarkdown
} from '../web/js/logic/io.js';

test('parseCSV 支持引号内逗号、双引号转义、CRLF 与 BOM', () => {
  const text = '\ufeff"标题","备注"\r\n"a, b","说""你好"""\r\n';
  const rows = parseCSV(text);
  assert.deepEqual(rows, [['标题', '备注'], ['a, b', '说"你好"']]);
});

test('csvToTasks 缺少标题列返回结构化错误', () => {
  const r = csvToTasks('日期,时间\n2026-11-29,10:00');
  assert.equal(r.tasks.length, 0);
  assert.match(r.errors[0], /标题/);
});

test('csvToTasks 映射状态/优先级/身份场景', () => {
  const csv = '标题,日期,状态,优先级,身份场景,标签\n写报告,2026-11-29,进行中,高,中小学生,a|b';
  const { tasks } = csvToTasks(csv);
  assert.equal(tasks[0].status, 'doing');
  assert.equal(tasks[0].priority, 'high');
  assert.equal(tasks[0].scene, 'student');
  assert.deepEqual(tasks[0].tags, ['a', 'b']);
});

test('tasksToCSV 往返：序列化后可再解析', () => {
  const tasks = [{ title: '含,逗号', date: '2026-11-29', time: '10:00', status: 'todo', priority: 'med', category: '工作', scene: '', tags: [], note: '' }];
  const csv = tasksToCSV(tasks);
  const { tasks: back } = csvToTasks(csv);
  assert.equal(back[0].title, '含,逗号');
});

test('parseBackupJSON：非法 JSON / 顶层数组 / 缺 tasks 均报错', () => {
  assert.equal(parseBackupJSON('{oops').ok, false);
  assert.equal(parseBackupJSON('[1,2]').ok, false);
  assert.match(parseBackupJSON('{"foo":1}').errors[0], /tasks/);
  const ok = parseBackupJSON('{"tasks":[{"title":"x"}],"pomo":{"records":[]}}');
  assert.equal(ok.ok, true);
  assert.equal(ok.tasks.length, 1);
});

test('buildBackup 带版本与时间戳，不接收 api 凭据字段', () => {
  const backup = buildBackup([{ title: 'x' }], { records: [] });
  assert.equal(backup.app, 'zhixu');
  assert.equal(backup.version, 4);
  assert.ok(backup.exportedAt);
  assert.equal(backup.api, undefined);
});

test('tasksToICS 生成 VCALENDAR 并转义特殊字符', () => {
  const ics = tasksToICS([{ id: '1', title: '买牛奶, 鸡蛋; 面包', date: '2026-11-29', time: '09:00', priority: 'low', category: '生活', note: '' }]);
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /BEGIN:VEVENT/);
  assert.match(ics, /买牛奶\\, 鸡蛋\\; 面包/);
});

test('tasksToMarkdown 生成复选框清单', () => {
  const md = tasksToMarkdown([{ title: 'x', status: 'done', date: '2026-11-29', time: '', priority: 'high', category: '工作', scene: '', subtasks: [{ text: '子', done: false }] }]);
  assert.match(md, /- \[x\] x/);
  assert.match(md, /- \[ \] 子/);
});

test('CSV 往返保留重复规则、子任务文本与完成态', () => {
  const tasks = [{
    title: '周报', date: '2026-11-29', time: '10:00', status: 'todo', priority: 'high',
    category: '工作', scene: '', tags: [], note: '', repeat: 'weekly',
    subtasks: [{ text: '列提纲', done: false }, { text: '写成稿', done: true }]
  }];
  const csv = tasksToCSV(tasks);
  const { tasks: back } = csvToTasks(csv);
  assert.equal(back[0].repeat, 'weekly');
  assert.deepEqual(back[0].subtasks.map((s) => s.text), ['列提纲', '写成稿']);
  assert.deepEqual(back[0].subtasks.map((s) => s.done), [false, true]);
});

test('CSV 子任务完成态前缀：[x]/[✓] 视为完成，[ ] 与旧版纯文本视为未完成', () => {
  const csv = '标题,子任务\n任务A,"[x] 已完成项；[ ] 未完成项；纯文本旧条目"';
  const { tasks } = csvToTasks(csv);
  assert.deepEqual(tasks[0].subtasks.map((s) => s.done), [true, false, false]);
  assert.deepEqual(tasks[0].subtasks.map((s) => s.text), ['已完成项', '未完成项', '纯文本旧条目']);
});

test('CSV 重复列接受中文标签，非法值回落 none', () => {
  const csv = '标题,重复\n任务A,每周\n任务B,乱七八糟';
  const { tasks } = csvToTasks(csv);
  assert.equal(tasks[0].repeat, 'weekly');
  assert.equal(tasks[1].repeat, 'none');
});

test('ICS 导出为本地 floating 时间（不带 UTC Z），并标注浮动时间', () => {
  const ics = tasksToICS([{ id: '1', title: '买牛奶', date: '2026-11-29', time: '09:00', priority: 'low', category: '生活', note: '' }]);
  assert.match(ics, /DTSTART:20261129T090000/);
  assert.match(ics, /X-FLOATING-TIME:LOCAL/);
  assert.doesNotMatch(ics, /DTSTART:[^\n]*Z/);
});
