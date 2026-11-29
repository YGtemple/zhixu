/**
 * 分页纯函数：首屏只渲染第一页，「加载更多」在已渲染条目上累积追加下一批。
 *
 * - `loaded` 为当前已渲染条数（首屏为一页大小，点击加载更多后按页递增）；
 * - 返回当前切片、剩余条数与总页数，渲染层据此决定是否展示「加载更多」；
 * - 纯模块，无 DOM / 插件依赖，便于单测。
 */
import { LIST_PAGE_SIZE } from './constants.js';

/**
 * @param {Array} tasks 已排序、已过滤的完整列表
 * @param {number} loaded 已渲染条数（不足一页时按一页兜底）
 * @param {number} [size] 每页条数
 */
export function paginate(tasks, loaded, size = LIST_PAGE_SIZE) {
  const count = Array.isArray(tasks) ? tasks.length : 0;
  const pageSize = Math.max(1, size);
  const show = Math.min(Math.max(loaded, pageSize), count);
  const slice = tasks.slice(0, show);
  const remain = count - show;
  const pages = Math.max(1, Math.ceil(count / pageSize));
  return { slice, remain, count, pages, visible: show, hasMore: remain > 0 };
}
