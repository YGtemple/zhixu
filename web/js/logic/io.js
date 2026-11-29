/**
 * 导入 / 导出纯逻辑：CSV 解析与序列化、JSON 备份校验、ICS 日历、Markdown 清单。
 * 校验失败时返回结构化错误（{ok:false, code, message}），不抛裸异常，便于 UI 展示。
 */

import { PRIORITY, STATUS, SCENE_PROFILES, REPEAT_LABEL, REPEAT_LABEL_TO_KEY } from '../core/constants.js';
import { todayStr, parseDateTime, pad } from '../core/date.js';

const STATUS_MAP = Object.fromEntries(Object.entries(STATUS).map(([k, v]) => [v, k]));
const PRI_MAP = Object.fromEntries(Object.entries(PRIORITY).map(([k, v]) => [v, k]));
const SCENE_NAME_TO_KEY = Object.fromEntries(SCENE_PROFILES.map((p) => [p.name, p.key]));

/** 解析 CSV 文本为二维数组（支持双引号转义、CRLF、BOM）。 */
export function parseCSV(text) {
  const src = String(text || '').replace(/^\ufeff/, '');
  const rows = [];
  let row = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inQ) {
      if (c === '"') {
        if (src[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
      } else cur += c;
    } else if (c === '"') {
      inQ = true;
    } else if (c === ',') {
      row.push(cur); cur = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.some((x) => String(x).trim() !== '')) rows.push(row);
      row = [];
    } else cur += c;
  }
  if (cur !== '' || row.length) {
    row.push(cur);
    if (row.some((x) => String(x).trim() !== '')) rows.push(row);
  }
  return rows;
}

/** CSV -> 候选任务（未做 schema 清洗，交给 tasks.sanitizeTask 复核）。 */
export function csvToTasks(text) {
  const rows = parseCSV(text);
  if (rows.length < 2) return { tasks: [], errors: ['CSV 至少需要一行表头和一行数据'] };
  const head = rows[0].map((h) => String(h).trim());
  const idx = (n) => head.indexOf(n);
  const iTitle = idx('标题');
  if (iTitle < 0) return { tasks: [], errors: ['CSV 表头缺少“标题”列'] };

  const iDate = idx('日期'), iTime = idx('时间'), iStatus = idx('状态'),
    iPri = idx('优先级'), iCat = idx('分类'), iScene = idx('身份场景'),
    iDur = idx('预计时长'), iTags = idx('标签'), iNote = idx('备注'),
    iRepeat = idx('重复'), iSubs = idx('子任务');

  const tasks = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const title = (iTitle >= 0 ? cells[iTitle] || '' : '').trim();
    if (!title) continue;
    const repeatCell = iRepeat >= 0 ? String(cells[iRepeat] || '').trim() : '';
    const repeat = REPEAT_LABEL_TO_KEY[repeatCell]
      || (['daily', 'weekly', 'monthly', 'yearly'].includes(repeatCell) ? repeatCell : 'none');
    const subtasks = iSubs >= 0
      ? String(cells[iSubs] || '').split(/[；;\n]/).map(parseSubtaskCell).filter((s) => s.text)
      : [];
    tasks.push({
      title,
      date: iDate >= 0 ? (cells[iDate] || '').trim() : '',
      time: iTime >= 0 ? (cells[iTime] || '').trim() : '',
      status: STATUS_MAP[(iStatus >= 0 ? cells[iStatus] || '' : '').trim()] || 'todo',
      priority: PRI_MAP[(iPri >= 0 ? cells[iPri] || '' : '').trim()] || 'med',
      category: (iCat >= 0 ? cells[iCat] || '' : '工作').trim() || '工作',
      scene: SCENE_NAME_TO_KEY[(iScene >= 0 ? cells[iScene] || '' : '').trim()] || '',
      duration: iDur >= 0 ? (parseInt(cells[iDur], 10) || 45) : 45,
      repeat,
      subtasks,
      tags: iTags >= 0 ? String(cells[iTags] || '').split('|').map((s) => s.trim()).filter(Boolean) : [],
      note: iNote >= 0 ? String(cells[iNote] || '') : ''
    });
  }
  return { tasks, errors: tasks.length ? [] : ['CSV 未解析到有效任务行'] };
}

function csvCell(v) {
  return '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
}

/**
 * 解析 CSV 子任务单元格条目。
 * 支持 `[x] 文本` / `[✓] 文本`（已完成）与 `[ ] 文本`（未完成）前缀；
 * 旧版无前缀纯文本按未完成处理，保持向后兼容。
 */
function parseSubtaskCell(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/^\[(x|✓|√|X| )\]\s*(.*)$/);
  if (!m) return { text: s, done: false };
  return { text: m[2].trim(), done: !!(m[1] && m[1] !== ' ') };
}

/** 子任务条目序列化为 `[x]` / `[ ]` 前缀，完成态随 CSV 往返。 */
function subtaskCell(sub) {
  return (sub.done ? '[x] ' : '[ ] ') + String(sub.text || '');
}

export function tasksToCSV(tasks) {
  const head = ['标题', '日期', '时间', '状态', '优先级', '分类', '身份场景', '预计时长', '重复', '标签', '备注', '子任务'];
  const rows = tasks.map((t) => [
    t.title, t.date, t.time, STATUS[t.status] || t.status, PRIORITY[t.priority] || t.priority,
    t.category, (SCENE_PROFILES.find((s) => s.key === t.scene) || {}).name || t.scene || '',
    t.duration || '', REPEAT_LABEL[t.repeat] || '', (t.tags || []).join('|'), t.note || '',
    (t.subtasks || []).filter((s) => s.text).map(subtaskCell).join('；')
  ]);
  return '\ufeff' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n');
}

/**
 * 解析 JSON 备份。返回 {ok, tasks, pomo, errors}。
 * 校验：顶层对象、tasks 为数组；pomo 若存在需为对象。不接受裸数组以外的松散结构。
 */
export function parseBackupJSON(text) {
  let data;
  try {
    data = JSON.parse(String(text).replace(/^\ufeff/, ''));
  } catch {
    return { ok: false, tasks: [], pomo: null, errors: ['文件不是有效的 JSON'] };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, tasks: [], pomo: null, errors: ['JSON 顶层必须是对象'] };
  }
  if (!Array.isArray(data.tasks)) {
    return { ok: false, tasks: [], pomo: null, errors: ['备份缺少 tasks 数组，无法识别为智序备份'] };
  }
  const pomo = data.pomo && typeof data.pomo === 'object' ? data.pomo : null;
  return { ok: true, tasks: data.tasks, pomo, errors: [] };
}

/** 生成备份对象。明确剔除 API 配置（含密钥），备份文件不携带凭据。 */
export function buildBackup(tasks, pomo) {
  return {
    app: 'zhixu',
    version: 4,
    exportedAt: new Date().toISOString(),
    tasks,
    pomo: pomo || { records: [], todayMins: 0, count: 0, dateStamp: '' }
  };
}

const ICS_ESCAPE = (s) => String(s || '').replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');

/** 本地墙钟时间 -> ICS floating 格式（不带 Z，不做 UTC 换算）。 */
function localStamp(d) {
  return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + 'T' + pad(d.getHours()) + pad(d.getMinutes()) + '00';
}

export function tasksToICS(tasks) {
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Zhixu//Schedule//ZH', 'CALSCALE:GREGORIAN',
    // 本应用不维护 IANA 时区库；导出为 floating 本地时间（见 README 说明）。
    'X-FLOATING-TIME:LOCAL'
  ];
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + '00Z';
  for (const t of tasks) {
    if (!t.date) continue;
    const start = parseDateTime(t.date, t.time || '09:00');
    if (!start) continue;
    const end = new Date(start.getTime() + 30 * 60000);
    lines.push(
      'BEGIN:VEVENT',
      'UID:' + t.id + '@zhixu',
      'DTSTAMP:' + stamp,
      'DTSTART:' + localStamp(start),
      'DTEND:' + localStamp(end),
      'SUMMARY:' + ICS_ESCAPE(t.title),
      'DESCRIPTION:' + ICS_ESCAPE('优先级 ' + (PRIORITY[t.priority] || '') + (t.note ? ' | ' + t.note : '')),
      'CATEGORIES:' + ICS_ESCAPE(t.category),
      'END:VEVENT'
    );
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

export function tasksToMarkdown(tasks, dateStr = todayStr()) {
  const byCat = {};
  const byScene = {};
  for (const t of tasks) {
    byCat[t.category] = (byCat[t.category] || 0) + 1;
    byScene[t.scene || '默认'] = (byScene[t.scene || '默认'] || 0) + 1;
  }
  const head = '# 智序任务清单 ' + dateStr + '\n\n> 共 ' + tasks.length +
    ' 个任务｜分类：' + Object.entries(byCat).map(([k, v]) => k + ' ' + v).join('、') +
    '｜身份：' + Object.entries(byScene).map(([k, v]) => k + ' ' + v).join('、') + '\n\n';
  const body = tasks.map((t) => '- [' + (t.status === 'done' ? 'x' : ' ') + '] ' + t.title +
    (t.date ? '（' + t.date + (t.time ? ' ' + t.time : '') + '）' : '') +
    ' · ' + (PRIORITY[t.priority] || '') + ' · ' + t.category +
    (t.scene ? ' · ' + (SCENE_PROFILES.find((s) => s.key === t.scene) || {}).name || t.scene : '') +
    (t.subtasks && t.subtasks.length ? '\n' + t.subtasks.map((s) => '  - [' + (s.done ? 'x' : ' ') + '] ' + s.text).join('\n') : '')
  ).join('\n');
  return head + body;
}
