// 前端小工具：安全地创建 DOM（只用 textContent，不拼接 HTML）以及时间格式化。
import { t } from './i18n.js';

/**
 * @param {string} tag
 * @param {Record<string, unknown>} [props] class / text / dataset / href 及其他属性
 * @param {(Node | string | null | undefined | false)[]} [children]
 */
export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = String(value);
    else if (key === 'text') node.textContent = String(value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key === 'href') {
      // 只允许 http/https 外链，并且不向目标站点泄露来源页面。
      if (/^https?:\/\//i.test(String(value))) {
        node.href = String(value);
        node.target = '_blank';
        node.rel = 'noopener noreferrer';
      }
    } else node.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child);
  }
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** 创建 SVG 节点；children 里的字符串同样只作为文本插入。 */
export function svg(tag, attributes = {}, children = []) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  node.append(...children);
  return node;
}

const pad = (value) => String(value).padStart(2, '0');

/** “5 分钟前”这样的相对时间。 */
export function relativeTime(iso, now = Date.now()) {
  const minutes = Math.round((now - Date.parse(iso)) / 60000);
  if (Number.isNaN(minutes)) return t('time.unknown');
  if (minutes < 1) return t('time.now');
  if (minutes < 60) return t('time.min', { n: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t('time.hour', { n: hours });
  return t('time.day', { n: Math.round(hours / 24) });
}

/** 本地时间，形如 12-29 09:15。 */
export function localTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
