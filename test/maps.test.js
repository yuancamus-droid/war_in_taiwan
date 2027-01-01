import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { RELIEF } from '../public/relief-index.js';
import { ROADS } from '../public/roads-index.js';
import { SAT } from '../public/sat-index.js';
import { has } from '../public/tiles.js';

test('地图的索引和文件一一对应，整个站点不超过 Cloudflare Pages 免费版的两万个文件', () => {
  const files = readdirSync(fileURLToPath(new URL('../public', import.meta.url)), { recursive: true })
    .filter((path) => /\.\w+$/.test(path))
    .map((path) => path.replaceAll('\\', '/'));
  const have = new Set(files.filter((path) => /^maps\/\w+\//.test(path)));
  const want = new Set();
  for (const [name, index, type] of [['relief', RELIEF, 'webp'], ['sat', SAT, 'webp'], ['roads', ROADS, 'json']]) {
    for (const [level, areas] of Object.entries(index)) {
      const count = 2 ** level;
      for (const [left, top, columns, rows] of areas) {
        for (let y = top; y < top + rows; y += 1) {
          for (let i = left; i < left + columns; i += 1) if (has(areas, i % count, y, count)) want.add(`maps/${name}/${level}/${i % count}/${y}.${type}`);
        }
      }
    }
  }
  assert.deepEqual([...want].filter((path) => !have.has(path)).slice(0, 5), [], '索引里有、实际没有的图');
  assert.deepEqual([...have].filter((path) => !want.has(path)).slice(0, 5), [], '索引里没有、白占名额的图');
  // 上传时还要加上 Leaflet、快照等几十个文件。
  assert.ok(files.length < 19900, `public/ 里有 ${files.length} 个文件`);
});
