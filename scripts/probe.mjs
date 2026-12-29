// 探测 config/sources.json 中每个信息源是否可用。
// 用法：npm run probe    详细结果写入 data/cache/probe-report.json
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { describeError, fetchSource } from '../src/fetcher.js';

const root = new URL('../', import.meta.url);
const { sources } = JSON.parse(await readFile(new URL('config/sources.json', root), 'utf8'));

const report = await Promise.all(
  sources.map(async (source) => {
    const started = Date.now();
    try {
      const items = await fetchSource(source);
      const dated = items.filter((item) => item.publishedAt).length;
      return { id: source.id, ok: true, ms: Date.now() - started, count: items.length, dated, sample: items.slice(0, 4) };
    } catch (error) {
      return { id: source.id, ok: false, ms: Date.now() - started, error: describeError(error) };
    }
  }),
);

for (const entry of report) {
  const status = entry.ok ? `OK    ${String(entry.count).padStart(4)} items (${entry.dated} dated)` : `FAIL  ${entry.error}`;
  console.log(`${entry.id.padEnd(14)} ${String(entry.ms).padStart(6)}ms  ${status}`);
}

await mkdir(new URL('data/cache/', root), { recursive: true });
await writeFile(new URL('data/cache/probe-report.json', root), JSON.stringify(report, null, 2), 'utf8');
console.log('report: data/cache/probe-report.json');
