// 极简 RSS 2.0 / Atom 解析器：只提取本项目需要的字段，不依赖第三方库。

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(input) {
  return String(input).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body) => {
    if (body[0] === '#') {
      const isHex = body[1] === 'x' || body[1] === 'X';
      const code = parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

/** 去掉 CDATA、HTML 标签和实体，得到单行纯文本。 */
export function toPlainText(input) {
  if (!input) return '';
  const unwrapped = String(input).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  const stripped = decodeEntities(unwrapped).replace(/<[^>]*>/g, ' ');
  return decodeEntities(stripped).replace(/\s+/g, ' ').trim();
}

/** 只放行 http/https 链接，其余（javascript: 等）和长得离谱的一律丢弃。 */
export function safeUrl(input) {
  try {
    const url = new URL(String(input).trim());
    return /^https?:$/.test(url.protocol) && url.href.length <= 2000 ? url.href : '';
  } catch {
    return '';
  }
}

function inner(block, name) {
  const match = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return match ? match[1] : '';
}

function attribute(tagSource, name) {
  const match = tagSource.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return match ? decodeEntities(match[1] ?? match[2] ?? '') : '';
}

function atomLink(block) {
  const links = block.match(/<link\b[^>]*>/gi) ?? [];
  const chosen =
    links.find((link) => /rel\s*=\s*["']alternate["']/i.test(link)) ??
    links.find((link) => !/\srel\s*=/i.test(link)) ??
    links[0];
  return chosen ? attribute(chosen, 'href') : '';
}

function toIso(raw) {
  const time = Date.parse(toPlainText(raw));
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

const MAX_SUMMARY = 400;
const HOUR_MS = 60 * 60 * 1000;

/** 海巡署把台北时间标成 GMT；多数条目只有日期，写成零点，这种按当天中午估，不当作确切时间。 */
function taipeiTime(iso) {
  const dateOnly = iso.endsWith('T00:00:00.000Z');
  const time = new Date(Date.parse(iso) + (dateOnly ? 4 : -8) * HOUR_MS).toISOString();
  return dateOnly ? { publishedAt: null, seenAt: time } : { publishedAt: time };
}

/**
 * @param {string} xml
 * @param {{wholeSummary?: boolean, taipeiTime?: boolean}} [source] config/sources.json 里这个源的条目：
 *        wholeSummary 是摘要不许截断，太长就不要；taipeiTime 是时间标错了时区
 * @returns {{title: string, link: string, summary: string, publishedAt: string | null, seenAt?: string}[]}
 */
export function parseFeed(xml, source = {}) {
  const text = String(xml ?? '');
  const isAtom = !/<item[\s>]/i.test(text) && /<entry[\s>]/i.test(text);
  const pattern = isAtom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi;
  const blocks = text.match(pattern) ?? [];

  return blocks
    .map((block) => {
      const rawLink = isAtom ? atomLink(block) : toPlainText(inner(block, 'link')) || atomLink(block);
      const rawDate =
        inner(block, 'pubDate') || inner(block, 'published') || inner(block, 'updated') || inner(block, 'dc:date');
      const summary = toPlainText(inner(block, 'description') || inner(block, 'summary') || inner(block, 'content'));
      const publishedAt = toIso(rawDate);
      return {
        title: toPlainText(inner(block, 'title')),
        link: safeUrl(rawLink),
        summary: source.wholeSummary && summary.length > MAX_SUMMARY ? '' : summary.slice(0, MAX_SUMMARY),
        publishedAt,
        ...(source.taipeiTime && publishedAt ? taipeiTime(publishedAt) : {}),
      };
    })
    .filter((item) => item.title && item.link);
}
