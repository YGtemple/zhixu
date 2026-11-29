/**
 * 番茄钟时间戳校正（纯函数，无 DOM / 定时器依赖）。
 *
 * 背景：`setInterval` 在页面后台、浏览器节流或设备休眠后会丢拍，
 * 单纯 `remain -= 1` 的递减方式会累积漂移。这里以绝对结束时间戳为准：
 * 每次 tick 用墙钟时间重算剩余秒数；页面回前台时按同一时间戳校正，
 * 到点即完成，不依赖定时器一次不差地触发。
 */

/** 计算结束时间戳；总秒数钳制为非负。 */
export function endAtFor(totalSecs, nowMs = Date.now()) {
  return nowMs + Math.max(0, Math.round(totalSecs)) * 1000;
}

/** 按墙钟重算剩余秒数；已过点返回 0。 */
export function remainSeconds(endAt, nowMs = Date.now()) {
  if (!endAt) return 0;
  return Math.max(0, Math.ceil((endAt - nowMs) / 1000));
}
