/**
 * 演示数据与身份场景模板（纯数据 + 纯函数，无 DOM 依赖）。
 * 场景包只内置 student / college / dev / creator 四包；其余身份沿用通用任务条目。
 */

import { todayStr, fmtDate, addDays } from './date.js';

export function demoTasks() {
  const T = todayStr();
  return [
    { title: '提交阶段答辩 PPT', date: T, time: '10:00', status: 'doing', priority: 'high', category: '工作', scene: 'college', duration: 90, tags: ['答辩'], subtasks: [{ text: '整理研究框架', done: true }, { text: '补完实验截图', done: false }], note: '导师周三前要初稿' },
    { title: '背 50 个考研英语词', date: T, time: '18:30', status: 'todo', priority: 'med', category: '学习', scene: 'student', duration: 25, tags: ['英语', '背诵'], repeat: 'daily', note: '用单词本过一遍' },
    { title: '整理本周错题本', date: T, time: '20:00', status: 'todo', priority: 'med', category: '学习', scene: 'student', duration: 45, tags: ['复习'] },
    { title: 'Code Review 待审 PR', date: T, time: '11:30', status: 'todo', priority: 'high', category: '工作', scene: 'dev', duration: 40, tags: ['CR'] },
    { title: '给回复邮件加草稿', date: T, time: '15:00', status: 'todo', priority: 'low', category: '生活', scene: '', duration: 20, tags: ['邮件'] },
    { title: '晚上健身 40 分钟', date: T, time: '19:30', status: 'todo', priority: 'low', category: '生活', scene: '', duration: 40, tags: ['健身'] },
    { title: '准备明天课程预习', date: fmtDate(addDays(new Date(), 1)), time: '20:00', status: 'todo', priority: 'med', category: '学习', scene: 'student', duration: 40, tags: ['预习'] },
    { title: '投出 3 份实习简历', date: fmtDate(addDays(new Date(), 1)), time: '10:00', status: 'todo', priority: 'high', category: '工作', scene: 'college', duration: 60, tags: ['求职'] },
    { title: '社团活动策划案', date: fmtDate(addDays(new Date(), 3)), time: '19:00', status: 'todo', priority: 'med', category: '学习', scene: 'college', duration: 90, tags: ['社团'] },
    { title: '视频脚本初稿', date: fmtDate(addDays(new Date(), 2)), time: '14:00', status: 'todo', priority: 'med', category: '工作', scene: 'creator', duration: 120, tags: ['脚本'] },
    { title: '复盘上周内容数据', date: fmtDate(addDays(new Date(), 4)), time: '16:00', status: 'todo', priority: 'low', category: '工作', scene: 'creator', duration: 30, tags: ['数据'] },
    { title: '图书馆自习', date: fmtDate(addDays(new Date(), 5)), time: '19:00', status: 'todo', priority: 'med', category: '学习', scene: 'college', duration: 120, tags: ['自习'] }
  ];
}

export function demoPomo() {
  return { records: [], todayMins: 0, count: 0, dateStamp: todayStr() };
}

/** 可用场景包 key（仅这四包内置模板）。 */
export const SCENE_PACK_KEYS = ['student', 'college', 'dev', 'creator'];

/**
 * 取指定身份的场景模板任务。日期相对今天偏移；now 可注入便于测试。
 * 返回的条目为候选任务，进入存储前仍由 sanitizeTask 清洗。
 */
export function scenePack(key, now = new Date()) {
  const T = todayStr(now);
  const shift = (d) => fmtDate(addDays(now, d));
  const defs = {
    student: [
      { title: '完成数学作业（第3章习题）', date: T, time: '19:00', duration: 60, priority: 'high', category: '学习', tags: ['作业'] },
      { title: '英语单词背诵 50 个', date: T, time: '07:30', duration: 20, repeat: 'daily', category: '学习', tags: ['背诵'] },
      { title: '整理本周错题本', date: shift(6), time: '15:00', duration: 45, repeat: 'weekly', category: '学习', tags: ['复习'] },
      { title: '阅读课外书 30 分钟', date: T, time: '21:00', duration: 30, repeat: 'daily', category: '学习', tags: ['阅读'] },
      { title: '准备明天课程预习', date: shift(1), time: '20:00', duration: 40, category: '学习', tags: ['预习'] },
      { title: '期中考试复习计划', date: shift(3), time: '19:30', duration: 90, priority: 'high', category: '学习', tags: ['考试'] }
    ],
    college: [
      { title: '导师组会汇报 PPT', date: shift(2), time: '14:00', duration: 120, priority: 'high', category: '学习', tags: ['组会'] },
      { title: '投递实习简历 3 份', date: T, time: '10:00', duration: 60, category: '学习', tags: ['求职'] },
      { title: '社团活动策划案', date: shift(4), time: '19:00', duration: 90, category: '学习', tags: ['社团'] },
      { title: '课程论文：查重与排版', date: shift(5), time: '20:00', duration: 120, priority: 'high', category: '学习', tags: ['论文'] },
      { title: '图书馆自习（高数/线代）', date: T, time: '19:00', duration: 120, repeat: 'daily', category: '学习', tags: ['自习'] },
      { title: '联系实习内推人', date: shift(1), time: '15:00', duration: 30, category: '学习', tags: ['求职'] }
    ],
    dev: [
      { title: 'Code Review 待审 PR', date: T, time: '10:00', duration: 60, priority: 'high', category: '工作', tags: ['CR'] },
      { title: '修复线上 bug：接口超时', date: T, time: '14:00', duration: 90, priority: 'high', category: '工作', tags: ['bug'] },
      { title: '技术分享 PPT 准备', date: shift(3), time: '19:00', duration: 120, category: '学习', tags: ['分享'] },
      { title: '学习新技术：Rust 所有权', date: shift(1), time: '20:00', duration: 60, category: '学习', tags: ['学习'] },
      { title: '重构用户鉴权模块', date: shift(5), time: '09:00', duration: 180, priority: 'high', category: '工作', tags: ['重构'] },
      { title: '写单元测试覆盖核心逻辑', date: shift(2), time: '15:00', duration: 90, category: '工作', tags: ['测试'] }
    ],
    creator: [
      { title: '选题策划与脚本撰写', date: T, time: '10:00', duration: 120, priority: 'high', category: '工作', tags: ['脚本'] },
      { title: '视频拍摄（产品测评）', date: shift(1), time: '14:00', duration: 180, category: '工作', tags: ['拍摄'] },
      { title: '剪辑与字幕校对', date: shift(2), time: '19:00', duration: 150, category: '工作', tags: ['剪辑'] },
      { title: '平台数据分析与回复评论', date: shift(3), time: '16:00', duration: 60, category: '工作', tags: ['运营'] },
      { title: '商务合作对接', date: shift(4), time: '11:00', duration: 45, category: '工作', tags: ['商务'] },
      { title: '粉丝群维护与互动', date: T, time: '21:00', duration: 30, repeat: 'daily', category: '工作', tags: ['社群'] }
    ]
  };
  return (defs[key] || []).map((item) => ({
    status: 'todo',
    priority: item.priority || 'med',
    category: item.category || '工作',
    scene: key,
    duration: item.duration || 45,
    tags: item.tags || [],
    subtasks: [],
    note: '',
    ...item
  }));
}

/** 任务签名：标题 + 日期 + 时间相同视为重复条目。 */
function packSignature(t) {
  return [String(t.title || ''), t.date || '', t.time || ''].join('|');
}

/**
 * 模板载入去重：与现有任务签名重复的条目跳过，避免重复点「载入模板」产生副本。
 * @returns {{added: object[], skipped: number}}
 */
export function dedupePack(existing, items) {
  const seen = new Set((existing || []).map(packSignature));
  const added = [];
  let skipped = 0;
  for (const item of items || []) {
    if (seen.has(packSignature(item))) { skipped += 1; continue; }
    seen.add(packSignature(item));
    added.push(item);
  }
  return { added, skipped };
}
