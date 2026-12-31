import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { addIslets } from '../public/islets.js';

test('钓鱼岛一带不着色（业主 2026-12-31 定）', () => {
  const data = addIslets(JSON.parse(readFileSync(new URL('../public/territories.json', import.meta.url), 'utf8')));
  const points = data.features.flatMap(({ geometry }) => geometry.coordinates.flat(2));
  assert.ok(points.length > 5000);
  assert.deepEqual(points.filter(([lon, lat]) => lat > 25.5 && lat < 26.1 && lon > 123.3 && lon < 124.7), []);
});
