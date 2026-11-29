/**
 * 本地规则型自然语言解析（离线兜底，不依赖任何模型）。
 *
 * 边界说明：这是规则匹配，不是真正的 NLU。覆盖常见相对日期、星期、时间表达；
 * 无法识别的部分原样保留为标题，绝不猜测日期。解析结果可被 AI 结果覆盖，
 * 但在未配置接口时单独提供可用的离线降级路径。
 *
 * 纯函数：now 可注入，便于测试固定日期。
 */

import { fmtDate, parseLocal, isValidYmd } from '../core/date.js';

const WEEKDAY_MAP = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 0, '天': 0 };

const SCENE_RULES = [
  { keys: /作业|中小学|初中|高中|中考|高考|小升初/, scene: 'student' },
  { keys: /大学|研究生|考研|保研|论文|导师|社团|实习/, scene: 'college' },
  { keys: /艺考|艺术生|画室|素描|色彩|速写|作品集|校考|统考/, scene: 'art' },
  { keys: /代码|编程|开发|bug|前端|后端|算法|技术|程序员|git|review/i, scene: 'dev' },
  { keys: /产品|运营|数据|需求|用户调研|prd|迭代|埋点|转化/i, scene: 'pm' },
  { keys: /设计|ui|ux|figma|ps|原型|视觉|品牌|插画/i, scene: 'designer' },
  { keys: /备课|教案|批改|教研|学生|班级|讲课|老师|教师/, scene: 'teacher' },
  { keys: /医护|医生|护士|值班|病例|查房|医院|患者|医疗/, scene: 'medical' },
  { keys: /自媒体|博主|视频|拍摄|剪辑|公众号|内容|粉丝|平台|短视频/, scene: 'creator' },
  { keys: /电商|淘宝|拼多多|进货|上架|客服|发货|店铺|订单|个体户/, scene: 'ecommerce' },
  { keys: /宝妈|育儿|宝宝|亲子|婴儿|早教|哄睡|辅食|幼儿园/, scene: 'mom' },
  { keys: /退休|养老|太极|广场舞|老年|保健|孙子|孙女/, scene: 'retiree' },
  { keys: /考公|国考|省考|事业编|考证|教资|cpa|法考|刷题|行测|申论/i, scene: 'exam' },
  { keys: /创业|融资|bp|路演|投资人|合伙人|团队|ceo|商业计划/i, scene: 'startup' }
];

/** 解析单句中的日期与时间，返回 {date, time}；识别不到则字段为 ''。 */
export function parseDateTimeFromSegment(seg, now = new Date()) {
  let date = '';
  let time = '';
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  if (/今天|今日|今早|今晨/.test(seg)) date = fmtDate(today);
  if (/明天|明日|明早|明晚/.test(seg)) date = fmtDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1));
  // 注意：先匹配“大后天”，否则会被“后天”抢先命中
  if (/大后天/.test(seg)) date = fmtDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 3));
  else if (/后天/.test(seg)) date = fmtDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 2));
  if (/月底|月末/.test(seg)) {
    date = fmtDate(new Date(today.getFullYear(), today.getMonth() + 1, 0));
  }

  const wk = seg.match(/(下)?(?:周|星期)([一二三四五六日天])/);
  if (wk) {
    const want = WEEKDAY_MAP[wk[2]];
    const cur = today.getDay();
    let add = (want - cur + 7) % 7;
    if (add === 0) add = 7;
    if (wk[1]) add += 7; // 下周
    date = fmtDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + add));
  }

  const md = seg.match(/(\d{1,2})月(\d{1,2})[日号]/);
  if (md) {
    let y = today.getFullYear();
    const m = parseInt(md[1], 10);
    const d = parseInt(md[2], 10);
    // 月份已过且未标明年份，默认顺延到下一年（边界修复）
    if (m - 1 < today.getMonth()) y += 1;
    // 显式校验日期真实存在；非法日（如 2 月 30 日）回空，不做 roll-over 推断
    if (isValidYmd(y, m, d)) date = fmtDate(new Date(y, m - 1, d));
  }

  const ymd = seg.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymd) {
    const y = +ymd[1], m = +ymd[2], d = +ymd[3];
    if (isValidYmd(y, m, d)) date = fmtDate(new Date(y, m - 1, d));
  }

  const tmList = Array.from(seg.matchAll(/(上午|早上|早晨|中午|下午|晚上|傍晚|凌晨)?(\d{1,2})[:：点](\d{1,2})?/g));
  const tm = tmList.length ? tmList[tmList.length - 1] : null;
  if (tm) {
    let h = parseInt(tm[2], 10);
    const mm = tm[3] ? parseInt(tm[3], 10) : 0;
    const w = tm[1] || '';
    if (/下午|晚上|傍晚/.test(w) && h < 12) h += 12;
    if (/凌晨/.test(w) && h === 12) h = 0;
    if (/中午/.test(w) && h < 12) h += 12;
    time = String(h).padStart(2, '0') + ':' + String(mm).padStart(2, '0');
  } else if (/早上|早晨|明早|今早|今晨/.test(seg)) time = '09:00';
  else if (/中午/.test(seg)) time = '12:00';
  else if (/下午/.test(seg)) time = '15:00';
  else if (/晚上|傍晚|明晚/.test(seg)) time = '20:00';

  return { date, time };
}

function classifyPriority(seg) {
  if (/紧急|加急|重要|马上|尽快|deadline|截止|交付/i.test(seg)) return 'high';
  if (/有空|随便|方便时|顺便/.test(seg)) return 'low';
  return 'med';
}

function classifyCategory(seg) {
  if (/学习|学|读|看书|背|复习|预习|课/.test(seg)) return '学习';
  if (/吃饭|睡觉|健身|跑步|散步|看电影|游戏|生活|买|做饭|逛/.test(seg)) return '生活';
  return '工作';
}

function classifyScene(seg) {
  for (const rule of SCENE_RULES) {
    if (rule.keys.test(seg)) return rule.scene;
  }
  return '';
}

function extractDuration(seg) {
  const durM = seg.match(/(\d+)\s*(小时|分钟|h|m)/i);
  if (!durM) return 45;
  const n = parseInt(durM[1], 10);
  return /小时|h/i.test(durM[2]) ? n * 60 : n;
}

function cleanTitle(seg) {
  return seg
    .replace(/(今天|今日|明天|明日|明早|明晚|今早|今晨|大后天|后天|月底|月末|早上|早晨|中午|下午|晚上|傍晚|凌晨|紧急|加急|马上|尽快)/g, '')
    .replace(/(下)?(?:周|星期)[一二三四五六日天]/g, '')
    .replace(/\d{1,2}月\d{1,2}[日号]/g, '')
    .replace(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/g, '')
    .replace(/\d{1,2}[:：点]\d{0,2}/g, '')
    .replace(/[，,。.\s]+/g, ' ')
    .trim();
}

/**
 * 解析整段输入为候选任务数组。
 * @returns {Array<{title:string,date:string,time:string,priority:string,category:string,scene:string,duration:number}>}
 */
export function parseTasks(text, now = new Date()) {
  const segments = String(text || '')
    .split(/[；;\n]|另外|还有|接着/)
    .map((s) => s.trim())
    .filter(Boolean);

  const tasks = [];
  for (const seg of segments) {
    const { date, time } = parseDateTimeFromSegment(seg, now);
    const priority = classifyPriority(seg);
    const category = classifyCategory(seg);
    const scene = classifyScene(seg);
    const duration = extractDuration(seg);
    let title = cleanTitle(seg);
    if (!title) title = seg;
    tasks.push({ title: title.slice(0, 80), date, time, priority, category, scene, duration });
  }
  return tasks;
}

/**
 * 自然语言改任务（本地规则，离线可用）。
 * 返回编辑计划 {kind, ...} 或 null（无法识别时不改任何任务）：
 * - batch-status：把高优未完成任务批量置为进行中；
 * - move：按关键词或日期匹配一条任务，调整其日期/时间。
 * 纯函数：tasks 只读，变更由上层 store action 落库。
 */
export function planNaturalEdit(tasks, text, now = new Date()) {
  if (/标记为进行中/.test(text) && /高优先级|高优|紧急/.test(text)) {
    const targets = tasks.filter((t) => t.priority === 'high' && t.status !== 'done');
    if (!targets.length) return null;
    return { kind: 'batch-status', ids: targets.map((t) => t.id), status: 'doing', count: targets.length };
  }
  if (/改到|调整到|挪到|推迟到|改期到/.test(text)) {
    const target = parseDateTimeFromSegment(text, now);
    if (!target.date && !target.time) return null;
    // 仅按标题关键词命中；不再按日期兜底猜测任务，避免误改他人事项。
    const key = text
      .replace(/把|将|改到|调整到|挪到|推迟到|改期到|明天|明日|今日|今天|后天|大后天|下周|星期|周[一二三四五六日天]|上午|下午|晚上|早上|早晨|中午|凌晨|月底|月末/gi, ' ')
      .replace(/\d{1,2}[:：点]\d{0,2}/g, ' ')
      .replace(/\d{1,2}月\d{1,2}[日号]/g, ' ')
      .replace(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/g, ' ')
      .replace(/[，,。.\s]+/g, ' ')
      .trim();
    // 通用指代词（任务/事项/东西等）不构成可匹配标题，避免误命中。
    const GENERIC_WORDS = new Set(['任务', '事项', '事情', '这个', '那个', '东西', '内容', '它', '该']);
    if (key.length < 2 || GENERIC_WORDS.has(key)) return null;
    const kw = key.slice(0, Math.min(6, key.length));
    const t = tasks.find((x) => x.status !== 'done' && x.title.includes(kw));
    if (!t) return null;
    return { kind: 'move', id: t.id, date: target.date || undefined, time: target.time || undefined };
  }
  return null;
}

/** 供测试复用：校验日期字符串合法。 */
export { parseLocal };
