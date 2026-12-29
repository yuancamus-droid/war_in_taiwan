// 对照英文维基百科条目的坐标，核对单位清单里的位置。
// 用法：npm run check-units [文件路径]    默认核对 config/units.json
// 摘要写入 data/cache/units-check.log，完整结果写入 data/cache/units-check.json
// 每个单位默认用 nameEn 搜索条目；可以在条目里加 "wiki": "条目名" 指定，或 "wiki": false 跳过。
// 注意：wiki 指向城市条目时，核对的只是“坐标确实在这座城市”，不能证明该单位驻在那里。
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const file = process.argv[2] ? new URL(process.argv[2], `file:///${process.cwd().replaceAll('\\', '/')}/`) : new URL('config/units.json', root);
const { units } = JSON.parse(await readFile(file, 'utf8'));
const API = 'https://en.wikipedia.org/w/api.php';
const HEADERS = { 'user-agent': 'TaiwanStraitSituationMap/1.0 (unit coordinate check; low volume)' };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function distanceKm(a, b) {
  const rad = (degrees) => (degrees * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

/** 被限流（429）时等一会儿重试一次，仍不行就放弃，由调用方决定是否继续。 */
async function query(params) {
  const url = `${API}?${new URLSearchParams({ action: 'query', format: 'json', prop: 'coordinates', redirects: '1', colimit: 'max', ...params })}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
    if (response.status === 429) {
      await sleep(Math.min(20, Number(response.headers.get('retry-after')) || 10) * 1000);
      continue;
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()).query ?? {};
  }
  throw new Error('HTTP 429 (rate limited)');
}

function compare(unit, page) {
  if (!page || page.missing !== undefined) return { status: 'not-found' };
  const point = page.coordinates?.[0];
  if (!point) return { status: 'no-coordinates', title: page.title };
  const km = distanceKm(unit, point);
  return { status: km <= 5 ? 'ok' : km <= 25 ? 'near' : 'far', title: page.title, km: Number(km.toFixed(1)), wikiLat: point.lat, wikiLon: point.lon };
}

const found = new Map();
// 第一步：按条目名批量查询，每 40 个合成一次请求。没有指定 wiki 的先拿 nameEn 当条目名试一次。
const titleOf = (unit) => (typeof unit.wiki === 'string' ? unit.wiki : unit.nameEn || unit.name);
const titled = units.filter((unit) => unit.wiki !== false);
for (let index = 0; index < titled.length; index += 40) {
  const batch = titled.slice(index, index + 40);
  try {
    const result = await query({ titles: [...new Set(batch.map(titleOf))].join('|') });
    const alias = new Map([...(result.normalized ?? []), ...(result.redirects ?? [])].map(({ from, to }) => [from, to]));
    const pages = new Map(Object.values(result.pages ?? {}).map((page) => [page.title, page]));
    for (const unit of batch) {
      let title = titleOf(unit);
      for (let hop = 0; hop < 3 && alias.has(title); hop += 1) title = alias.get(title);
      found.set(unit.id, compare(unit, pages.get(title)));
    }
  } catch (error) {
    for (const unit of batch) found.set(unit.id, { status: 'error', error: error.message });
  }
  await sleep(1500);
}
// 第二步：nameEn 不是现成条目名的，改用搜索逐条慢速查询。
// 被限流或超过总时限就停下，剩下的如实标为 unchecked，不硬撑。
const deadline = Date.now() + 150 * 1000;
let blocked = '';
for (const unit of units) {
  if (unit.wiki === false) {
    found.set(unit.id, { status: 'skipped' });
    continue;
  }
  const first = found.get(unit.id);
  if (typeof unit.wiki === 'string' || (first && !['not-found', 'error'].includes(first.status))) continue;
  if (!blocked && Date.now() > deadline) blocked = 'time limit reached';
  if (blocked) {
    found.set(unit.id, { status: 'unchecked', error: blocked });
    continue;
  }
  try {
    const result = await query({ generator: 'search', gsrsearch: unit.nameEn || unit.name, gsrlimit: '1' });
    found.set(unit.id, compare(unit, Object.values(result.pages ?? {})[0]));
  } catch (error) {
    if (/429/.test(error.message)) blocked = 'rate limited by Wikipedia';
    found.set(unit.id, { status: 'unchecked', error: error.cause?.code ?? error.message });
  }
  await sleep(1500);
}

const results = units.map((unit) => ({ id: unit.id, name: unit.nameEn || unit.name, lat: unit.lat, lon: unit.lon, cityLevel: typeof unit.wiki === 'string' && /city-level/.test(unit.noteEn ?? ''), ...found.get(unit.id) }));
const tally = {};
for (const entry of results) tally[entry.status] = (tally[entry.status] ?? 0) + 1;
const line = (entry) => `${entry.status.padEnd(15)} ${entry.id.padEnd(18)} ${entry.km === undefined ? (entry.title ?? entry.error ?? '') : `${entry.km} km  ${entry.title} (${entry.wikiLat.toFixed(3)}, ${entry.wikiLon.toFixed(3)})  ours (${entry.lat}, ${entry.lon})`}`;
const summary = [
  JSON.stringify(tally),
  `ok 中有 ${results.filter((entry) => entry.status === 'ok' && entry.cityLevel).length} 条只核对到所在城市`,
  '--- 需要查看的条目 ---',
  ...results.filter((entry) => entry.status !== 'ok').map(line),
  '--- ok（条目名与单位名不同的，确认是否找对了条目）---',
  ...results.filter((entry) => entry.status === 'ok' && !entry.cityLevel).map((entry) => `${entry.id.padEnd(18)} ${String(entry.km).padStart(5)} km  ${entry.title}`),
];
console.log(summary.join('\n'));

await mkdir(new URL('data/cache/', root), { recursive: true });
await writeFile(new URL('data/cache/units-check.log', root), summary.join('\n'), 'utf8');
await writeFile(new URL('data/cache/units-check.json', root), JSON.stringify({ file: file.pathname, tally, results }), 'utf8');
