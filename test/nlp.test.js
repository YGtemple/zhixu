import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTasks, parseDateTimeFromSegment, planNaturalEdit } from '../web/js/logic/nlp.js';

const NOW = new Date(2026, 10, 28, 10, 0); // 周六

test('相对日期：明天 / 后天 / 大后天 顺序正确', () => {
  assert.equal(parseDateTimeFromSegment('明天开会', NOW).date, '2026-11-29');
  assert.equal(parseDateTimeFromSegment('后天开会', NOW).date, '2026-11-30');
  assert.equal(parseDateTimeFromSegment('大后天开会', NOW).date, '2026-12-01');
});

test('下周星期一顺延到下一周', () => {
  assert.equal(parseDateTimeFromSegment('下周一汇报', NOW).date, '2026-12-07');
  assert.equal(parseDateTimeFromSegment('这周三', NOW).date, '2026-12-02');
});

test('月份日期：已过月份顺延到下一年', () => {
  assert.equal(parseDateTimeFromSegment('12月31日总结', NOW).date, '2026-12-31');
  assert.equal(parseDateTimeFromSegment('1月5日考试', NOW).date, '2027-01-05');
});

test('上午/下午/晚上/凌晨时间换算', () => {
  assert.equal(parseDateTimeFromSegment('下午3点开会', NOW).time, '15:00');
  assert.equal(parseDateTimeFromSegment('晚上8点出门', NOW).time, '20:00');
  assert.equal(parseDateTimeFromSegment('凌晨12点出发', NOW).time, '00:00');
  assert.equal(parseDateTimeFromSegment('早上锻炼', NOW).time, '09:00');
});

test('优先级 / 分类 / 场景 / 时长识别', () => {
  const [t] = parseTasks('紧急提交代码修复 bug，2小时', NOW);
  assert.equal(t.priority, 'high');
  assert.equal(t.category, '工作');
  assert.equal(t.scene, 'dev');
  assert.equal(t.duration, 120);
  const [s] = parseTasks('复习英语单词30分钟', NOW);
  assert.equal(s.category, '学习');
  assert.equal(s.duration, 30);
});

test('多段拆分与标题清洗', () => {
  const tasks = parseTasks('明天下午3点开会；买牛奶', NOW);
  assert.equal(tasks.length, 2);
  assert.equal(tasks[0].date, '2026-11-29');
  assert.ok(!tasks[0].title.includes('下午'));
  assert.equal(tasks[1].date, '');
});

test('无法识别日期时保留空日期，不猜测', () => {
  const [t] = parseTasks('随便想想方案', NOW);
  assert.equal(t.date, '');
  assert.equal(t.priority, 'low');
});

test('非法月日（2月30日、13月）回空，不做 roll-over 推断', () => {
  assert.equal(parseDateTimeFromSegment('2月30日交稿', NOW).date, '');
  assert.equal(parseDateTimeFromSegment('13月5日开会', NOW).date, '');
  assert.equal(parseDateTimeFromSegment('2026-02-30 体检', NOW).date, '');
});

test('planNaturalEdit：批量把高优未完成任务置为进行中', () => {
  const tasks = [
    { id: 'a', title: '紧急修复', priority: 'high', status: 'todo', date: '', time: '' },
    { id: 'b', title: '普通事项', priority: 'med', status: 'todo', date: '', time: '' },
    { id: 'c', title: '高优已完成', priority: 'high', status: 'done', date: '', time: '' }
  ];
  const plan = planNaturalEdit(tasks, '把高优先级任务标记为进行中', NOW);
  assert.equal(plan.kind, 'batch-status');
  assert.deepEqual(plan.ids, ['a']);
  assert.equal(plan.count, 1);
});

test('planNaturalEdit：按关键词把任务改期到明天下午3点', () => {
  const tasks = [{ id: 'a', title: '写季度周报', priority: 'med', status: 'todo', date: '2026-11-28', time: '10:00' }];
  const plan = planNaturalEdit(tasks, '把写季度周报改到明天下午3点', NOW);
  assert.equal(plan.kind, 'move');
  assert.equal(plan.id, 'a');
  assert.equal(plan.date, '2026-11-29');
  assert.equal(plan.time, '15:00');
});

test('planNaturalEdit：无匹配任务或无日期时间时返回 null', () => {
  const tasks = [{ id: 'a', title: '写周报', priority: 'med', status: 'todo', date: '', time: '' }];
  assert.equal(planNaturalEdit(tasks, '随便聊聊', NOW), null);
  assert.equal(planNaturalEdit(tasks, '把写周报改期', NOW), null);
});

test('planNaturalEdit：改期只按标题关键词命中，不按日期兜底误改', () => {
  const tasks = [
    { id: 'a', title: '写季度周报', priority: 'med', status: 'todo', date: '2026-11-29', time: '10:00' },
    { id: 'b', title: '准备答辩 PPT', priority: 'med', status: 'todo', date: '2026-11-29', time: '14:00' }
  ];
  // 同日期两条任务，说法里没有可匹配的标题词：不得按日期挑一条改期
  assert.equal(planNaturalEdit(tasks, '把任务改到明天下午3点', NOW), null);
  // 关键词与标题命中时才移动
  const plan = planNaturalEdit(tasks, '把准备答辩 PPT 挪到后天', NOW);
  assert.equal(plan.kind, 'move');
  assert.equal(plan.id, 'b');
  assert.equal(plan.date, '2026-11-30');
});

test('planNaturalEdit：通用指代词不构成标题关键词，返回 null', () => {
  const tasks = [
    { id: 'a', title: '任务甲', priority: 'med', status: 'todo', date: '2026-11-29', time: '' },
    { id: 'b', title: '任务乙', priority: 'med', status: 'todo', date: '2026-11-29', time: '' }
  ];
  assert.equal(planNaturalEdit(tasks, '把任务改到明天下午3点', NOW), null);
});

test('planNaturalEdit：已完成任务不作为改期目标', () => {
  const tasks = [
    { id: 'a', title: '整理错题本', priority: 'med', status: 'done', date: '2026-11-29', time: '' },
    { id: 'b', title: '阅读课外书', priority: 'med', status: 'todo', date: '', time: '' }
  ];
  assert.equal(planNaturalEdit(tasks, '把整理错题本改到明天', NOW), null);
});
