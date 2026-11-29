/**
 * AI 客户端（独立隔离模块）。
 *
 * 安全边界：
 * - 代码仓库、备份导出、日志、报告中都不包含任何 API Key；Key 只能由用户在本机填写，
 *   保存在本机存储中。模块不记录、不上报 Key。
 * - 未配置接口时调用 chat() 会抛 NO_CONFIG，由视图走本地规则兜底；绝不伪造模型结果。
 * - 响应为空或解析失败抛 PARSE 错误；是否回退到本地规则由上层显式决定并标注来源。
 * - 网络/HTTP 错误分类抛出，便于 UI 给出可理解的提示，而不是把异常原样摊给用户。
 *
 * fetchImpl 可注入，便于在测试中替换；生产环境用浏览器/ WebView 原生 fetch。
 */

import { todayStr } from '../core/date.js';

function makeError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * 纯函数：把一批完整的 SSE `data:` 行解析为累计文本。
 * - `[DONE]` 与空 data 行跳过；
 * - 非法 JSON 分片跳过，不拖垮整段流；
 * - 同时兼容 `delta.content` 与 `message.content` 两种形态。
 */
export function sseLinesToDelta(lines) {
  let out = '';
  for (const line of lines) {
    if (!line.startsWith('data:')) continue;
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') continue;
    try {
      const j = JSON.parse(data);
      const choice = j.choices && j.choices[0];
      const delta = choice && ((choice.delta && choice.delta.content) || (choice.message && choice.message.content));
      if (delta) out += delta;
    } catch { /* 跳过无法解析的 SSE 分片 */ }
  }
  return out;
}

export function createAiClient({ getConfig, bumpQuota, fetchImpl }) {
  const doFetch = fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);

  function isConfigured(cfg) {
    const c = cfg || getConfig();
    return !!(c && c.url && c.key);
  }

  function checkQuota(cfg) {
    if (cfg.dateStamp !== todayStr()) {
      cfg.dateStamp = todayStr();
      cfg.usedToday = 0;
    }
    if (cfg.dailyLimit > 0 && (cfg.usedToday || 0) >= cfg.dailyLimit) {
      throw makeError('QUOTA', '今日 AI 调用已达自设上限（' + cfg.dailyLimit + '），可在 API 管理调高');
    }
    if (cfg.sessionLimit > 0 && (cfg.usedSession || 0) >= cfg.sessionLimit) {
      throw makeError('QUOTA', '本会话 AI 调用已达自设上限（' + cfg.sessionLimit + '），刷新或调高');
    }
  }

  /**
   * 调用兼容 OpenAI 协议的接口。
   * @param {Array<{role:string,content:string}>} messages
   * @param {object} opts {json:boolean, onToken:function, signal:AbortSignal}
   * @returns {Promise<string>} 模型文本内容
   */
  async function chat(messages, opts = {}) {
    const cfg = getConfig();
    if (!isConfigured(cfg)) throw makeError('NO_CONFIG', '未配置 API 接口与密钥');
    if (!doFetch) throw makeError('UNSUPPORTED', '当前环境不支持网络请求');
    checkQuota(cfg);

    const body = {
      model: cfg.model || 'gpt-4o-mini',
      messages,
      temperature: Number(cfg.temperature) || 0.4,
      max_tokens: Number(cfg.maxTokens) || 2048,
      stream: !!cfg.stream
    };
    if (opts.json) body.response_format = { type: 'json_object' };

    let res;
    try {
      res = await doFetch(cfg.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key },
        body: JSON.stringify(body),
        signal: opts.signal
      });
    } catch (e) {
      throw makeError('NETWORK', '网络请求失败：' + (e && e.message ? e.message : '无法连接接口'));
    }

    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 200); } catch { /* ignore */ }
      throw makeError('HTTP', '接口返回 HTTP ' + res.status + (detail ? '：' + detail : ''));
    }

    if (typeof bumpQuota === 'function') bumpQuota();

    let out = '';
    if (!body.stream) {
      let data;
      try { data = await res.json(); } catch { throw makeError('PARSE', '接口返回不是合法 JSON'); }
      out = data && data.choices && data.choices[0] && data.choices[0].message
        ? data.choices[0].message.content || '' : '';
    } else {
      const reader = res.body && res.body.getReader ? res.body.getReader() : null;
      if (!reader) throw makeError('PARSE', '流式响应不可读');
      const decoder = new TextDecoder();
      let buf = '';
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        const piece = sseLinesToDelta(lines);
        if (piece) {
          out += piece;
          if (typeof opts.onToken === 'function') opts.onToken(out);
        }
      }
    }

    if (!out || !out.trim()) throw makeError('PARSE', '接口返回为空');
    return out;
  }

  /** 从模型文本中抽取 JSON 对象；抽取失败返回 null，由上层决定兜底。 */
  function extractJSON(text) {
    if (!text) return null;
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try { return JSON.parse(match[0]); } catch { return null; }
  }

  /**
   * 连通性测试：发一条最小请求，不计数配额。
   * 返回 {ok, status, message}；网络/HTTP 错误不抛裸异常，统一交 UI 展示。
   */
  async function testConnection(override) {
    const cfg = { ...getConfig(), ...(override || {}) };
    if (!isConfigured(cfg)) return { ok: false, status: 0, message: '未配置接口与密钥' };
    if (!doFetch) return { ok: false, status: 0, message: '当前环境不支持网络请求' };
    let res;
    try {
      res = await doFetch(cfg.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key },
        body: JSON.stringify({ model: cfg.model || 'gpt-4o-mini', messages: [{ role: 'user', content: 'hi' }], max_tokens: 8 })
      });
    } catch (e) {
      return { ok: false, status: 0, message: '网络请求失败：' + (e && e.message ? e.message : '无法连接接口') };
    }
    if (!res.ok) return { ok: false, status: res.status, message: '接口返回 HTTP ' + res.status };
    return { ok: true, status: res.status, message: '连接成功' };
  }

  return { chat, isConfigured, extractJSON, testConnection };
}
