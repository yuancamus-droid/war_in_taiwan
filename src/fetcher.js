// 抓取单个信息源并归一化为统一的条目结构。
import { gunzipSync } from 'node:zlib';
import { parseFeed, safeUrl } from './rss.js';

const USER_AGENT = 'Mozilla/5.0 (compatible; NewsFeedReader/1.0)';
const ACCEPT = 'application/rss+xml, application/atom+xml, application/xml, application/json, text/xml;q=0.9, */*;q=0.5';
const MAX_BYTES = 8 * 1024 * 1024;
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

async function readCapped(response) {
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body ?? []) {
    total += chunk.byteLength;
    if (total > MAX_BYTES) throw new Error('响应体超过大小上限');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function download(url) {
  // new URL() 会自动对查询串里的中文和空格做百分号编码，配置文件里可以直接写可读的 URL。
  const response = await fetch(new URL(url), {
    headers: { 'user-agent': USER_AGENT, accept: ACCEPT },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
  return readCapped(response);
}

const bare = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/** 去掉标题末尾的栏目名和站名：“… | 兩岸 | 中央社 CNA”“…-新华网”“… - Focus Taiwan”。 */
export function stripSiteName(title, siteNames) {
  if (/\p{Script=Han}/u.test(title)) {
    const [head] = title.split(/\s*[|｜]\s*|\s+[-–—]\s+|--|_|-(?=\p{Script=Han}+网$)/u);
    return [...head].length >= 8 ? head : title;
  }
  // 英文标题里破折号很常见，只去掉确实是站名的最后一段。
  const [, head, tail] = /^(.+)\s+[|–—-]\s+(.+)$/.exec(title) ?? [];
  return tail && bare(siteNames).includes(bare(tail)) ? head : title;
}

/**
 * 解析 GDELT 文章清单的一个文件：每行一个 JSON。只留 outlets 名单里的媒体的中英文报道，博客和读者投书不要。
 * @param {string} minute 这个文件的时间，ISO 格式
 * @param {Record<string, [string, string]>} outlets 域名 -> [中文名, 英文名]
 */
export function parseGal(text, minute, outlets) {
  const items = [];
  for (const line of text.split('\n')) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    const link = safeUrl(row.url);
    if (!link || !/^(?:en|zh)/.test(row.lang)) continue;
    const { hostname } = new URL(link);
    const domain = hostname.split('.').map((_, i, labels) => labels.slice(i).join('.')).find((name) => Object.hasOwn(outlets, name));
    if (!domain || /^(?:blog|forum|opinion|talk)\./.test(hostname)) continue;
    const [publisher, publisherEn] = outlets[domain];
    const title = stripSiteName(String(row.title ?? '').replace(/\s+/g, ' ').trim(), `${publisherEn} ${row.outletName} ${domain}`);
    if (!title) continue;
    // GDELT 认不出发表时间时，填的就是它看到这篇的那一分钟。
    const date = Date.parse(row.date);
    const known = Number.isFinite(date) && Math.abs(date - Date.parse(minute)) >= MINUTE_MS;
    items.push({ title, link, summary: '', publishedAt: known ? new Date(date).toISOString() : null, seenAt: minute, publisher, publisherEn });
  }
  return items;
}

/** GDELT 文章清单每分钟一个压缩文件，多数分钟没有。从上次成功前 2 小时取到现在，最多 24 小时。 */
async function fetchGdelt({ url, outlets }, { since, log = () => {} } = {}) {
  const now = Date.now();
  const minutes = [];
  const from = Math.max(now - 24 * HOUR_MS, (Date.parse(since ?? '') || 0) - 2 * HOUR_MS);
  for (let at = Math.ceil(from / MINUTE_MS) * MINUTE_MS; at < now; at += MINUTE_MS) minutes.push(new Date(at).toISOString());

  const items = [];
  const errors = [];
  let files = 0;
  let bytes = 0;
  const worker = async () => {
    // 连不上时尽早停，不把每一分钟都试到超时。
    while (minutes.length && errors.length < 10) {
      const minute = minutes.pop();
      try {
        const packed = await download(`${url}${minute.replace(/\D/g, '').slice(0, 14)}.gal.json.gz`);
        items.push(...parseGal(gunzipSync(packed, { maxOutputLength: 8 * MAX_BYTES }).toString('utf8'), minute, outlets));
        files += 1;
        bytes += packed.length;
      } catch (error) {
        if (error.status !== 404) errors.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  log(`GDELT：${files} 个清单文件，${(bytes / 1e6).toFixed(1)} MB，${errors.length} 个没取到`);
  if (errors.length >= 10) throw errors[0];
  if (files === 0) throw new Error('没有找到清单文件');
  return items;
}

/** 把底层网络错误转成简短可读的说明。 */
export function describeError(error) {
  if (error?.name === 'TimeoutError') return '请求超时';
  const code = error?.cause?.code;
  return code ? `${error.message} (${code})` : String(error?.message ?? error);
}

/** @param {{since?: string | null, log?: (line: string) => void}} [options] since 是这个源上次成功的时间 */
export async function fetchSource(source, options) {
  if (source.type === 'gdelt') return fetchGdelt(source, options);
  if (source.type !== 'rss') throw new Error(`未知的信息源类型：${source.type}`);
  const items = parseFeed((await download(source.url)).toString('utf8'), source);
  // 返回 200 的验证页或报错页解析不出条目：算作失败，这样会沿用上一轮的事件，而不是把这个源清空。
  if (items.length === 0) throw new Error('没有解析出任何条目');
  return items;
}
