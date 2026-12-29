// 界面语言：词典查找、语言切换，以及把静态 HTML 里的文字换成当前语言。
import en from './i18n-en.js';
import zh from './i18n-zh.js';

export const DICTIONARIES = { zh, en };
const STORAGE_KEY = 'tsm.lang';
const listeners = new Set();

function initialLanguage() {
  // 网址里的 ?lang=en / ?lang=zh 优先，方便分享指定语言的链接。
  const requested = new URLSearchParams(globalThis.location?.search ?? '').get('lang');
  if (requested && requested in DICTIONARIES) return requested;
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (saved && saved in DICTIONARIES) return saved;
  } catch {
    // 隐私模式下 localStorage 可能不可用，退回浏览器语言。
  }
  return String(globalThis.navigator?.language ?? 'zh').toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

let current = initialLanguage();

export const getLang = () => current;

/** 查词典并替换 {name} 占位符；缺失的键原样返回，方便发现漏译。 */
export function translate(lang, key, params = {}) {
  const template = DICTIONARIES[lang]?.[key] ?? DICTIONARIES.zh[key] ?? key;
  return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
}

export const t = (key, params) => translate(current, key, params);

/** 双语数据字段：英文界面优先用英文值，没有就退回中文值。 */
export const localized = (zhValue, enValue) => (current === 'en' && enValue ? enValue : zhValue ?? '');

export function setLang(lang) {
  if (!(lang in DICTIONARIES) || lang === current) return;
  current = lang;
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, lang);
  } catch {
    // 存不下来也不影响本次切换。
  }
  for (const listener of listeners) listener(lang);
}

export const onLangChange = (listener) => listeners.add(listener);

/**
 * 翻译静态标记：data-i18n="键" 替换文字，data-i18n-attr="属性:键,属性:键" 替换属性。
 * @param {ParentNode} root
 */
export function applyStatic(root) {
  for (const node of root.querySelectorAll('[data-i18n]')) node.textContent = t(node.dataset.i18n);
  for (const node of root.querySelectorAll('[data-i18n-attr]')) {
    for (const pair of node.dataset.i18nAttr.split(',')) {
      const [attribute, key] = pair.split(':');
      node.setAttribute(attribute.trim(), t(key.trim()));
    }
  }
}
