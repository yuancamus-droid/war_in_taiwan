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

/** 只放行 http/https 链接，其余（javascript: 等）一律丢弃。 */
export function safeUrl(input) {
  try {
    const url = new URL(String(input).trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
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

/**
 * @param {string} xml
 * @returns {{title: string, link: string, summary: string, publishedAt: string | null, publisher: string}[]}
 */
export function parseFeed(xml) {
  const text = String(xml ?? '');
  const isAtom = !/<item[\s>]/i.test(text) && /<entry[\s>]/i.test(text);
  const pattern = isAtom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi;
  const blocks = text.match(pattern) ?? [];

  return blocks
    .map((block) => {
      const rawLink = isAtom ? atomLink(block) : toPlainText(inner(block, 'link')) || atomLink(block);
      const rawDate =
        inner(block, 'pubDate') || inner(block, 'published') || inner(block, 'updated') || inner(block, 'dc:date');
      const rawSummary = inner(block, 'description') || inner(block, 'summary') || inner(block, 'content');
      return {
        title: toPlainText(inner(block, 'title')),
        link: safeUrl(rawLink),
        summary: toPlainText(rawSummary).slice(0, 400),
        publishedAt: toIso(rawDate),
        publisher: toPlainText(inner(block, 'source')),
      };
    })
    .filter((item) => item.title && item.link);
}
