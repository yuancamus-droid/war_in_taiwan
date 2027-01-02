// 探测 config/sources.json 里每个信息源是否可用。用法：npm run probe
import { appendFile, readFile } from 'node:fs/promises';
import { classify } from '../src/classify.js';
import { describeError, fetchSource } from '../src/fetcher.js';

const { sources } = JSON.parse(await readFile(new URL('../config/sources.json', import.meta.url), 'utf8'));
const notes = [];

const rows = await Promise.all(
  sources.map(async (source) => {
    const started = Date.now();
    const row = (...cells) => [source.name, `${((Date.now() - started) / 1000).toFixed(1)} 秒`, ...cells];
    try {
      const items = await fetchSource(source, { log: (line) => notes.push(line) });
      const relevant = items.filter((item) => classify(item.title, item.summary));
      return row('通', `取到 ${items.length} 条，相关 ${relevant.length} 条`, relevant[0]?.title ?? '');
    } catch (error) {
      return row('不通', describeError(error), '');
    }
  }),
);

const table = [['来源', '用时', '结果', '数量或原因', '其中一条'], Array(5).fill('---'), ...rows]
  .map((cells) => `| ${cells.map((cell) => cell.replaceAll('|', '／')).join(' | ')} |`);
const report = [...table, '', ...notes, ''].join('\n');
console.log(report);
// 在 GitHub 上运行时，同一张表也显示在运行结果页上。
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report);
