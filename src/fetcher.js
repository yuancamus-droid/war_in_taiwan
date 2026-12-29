// 抓取单个信息源并归一化为统一的条目结构。
import { parseFeed, safeUrl } from './rss.js';

const USER_AGENT = 'Mozilla/5.0 (compatible; TaiwanStraitSituationMap/1.0)';
const ACCEPT = 'application/rss+xml, application/atom+xml, application/xml, application/json, text/xml;q=0.9, */*;q=0.5';
const MAX_BYTES = 4 * 1024 * 1024;

async function readCapped(response) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel();
      throw new Error('响应体超过大小上限');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export async function fetchText(url, { timeoutMs = 15000 } = {}) {
  // new URL() 会自动对查询串里的中文和空格做百分号编码，配置文件里可以直接写可读的 URL。
  const response = await fetch(new URL(url), {
    headers: { 'user-agent': USER_AGENT, accept: ACCEPT },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return readCapped(response);
}

function parseGdeltDate(raw) {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(raw ?? '');
  return match ? `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}.000Z` : null;
}

/** 解析 GDELT DOC 2.0 API 的 artlist JSON。 */
export function parseGdelt(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`GDELT 返回了非 JSON 内容：${String(text).slice(0, 80)}`);
  }
  return (data.articles ?? [])
    .map((article) => ({
      title: String(article.title ?? '').replace(/\s+/g, ' ').trim(),
      link: safeUrl(article.url ?? ''),
      summary: '',
      publishedAt: parseGdeltDate(article.seendate),
      publisher: String(article.domain ?? ''),
    }))
    .filter((item) => item.title && item.link);
}

/** 把底层网络错误转成简短可读的说明。 */
export function describeError(error) {
  if (error?.name === 'TimeoutError') return '请求超时';
  const code = error?.cause?.code;
  return code ? `${error.message} (${code})` : String(error?.message ?? error);
}

export async function fetchSource(source, options) {
  const text = await fetchText(source.url, options);
  if (source.type === 'gdelt') return parseGdelt(text);
  if (source.type === 'rss') {
    const items = parseFeed(text);
    // 返回 200 的验证页或报错页解析不出条目：算作失败，这样会沿用上一轮的事件，而不是把这个源清空。
    if (items.length === 0) throw new Error('没有解析出任何条目');
    return items;
  }
  throw new Error(`未知的信息源类型：${source.type}`);
}
