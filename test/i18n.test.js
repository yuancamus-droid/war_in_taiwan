import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DICTIONARIES, translate } from '../public/i18n.js';
import { CONFIDENCE_LEVELS } from '../src/analysis.js';
import { CATEGORIES } from '../src/classify.js';
import { PLACES } from '../src/places.js';
import { FACTION_IDS, OVERLAY_KINDS, UNIT_TYPE_IDS } from '../src/siteconfig.js';

const publicDir = new URL('../public/', import.meta.url);
const configDir = new URL('../config/', import.meta.url);
const { zh, en } = DICTIONARIES;
const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

test('中英词典的键和占位符完全一致，且没有空白译文', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort());
  for (const key of Object.keys(zh)) {
    assert.deepEqual(placeholders(en[key]), placeholders(zh[key]), `占位符不一致：${key}`);
    assert.ok(zh[key].trim() && en[key].trim(), `译文为空：${key}`);
  }
});

test('translate 替换占位符，缺失的键原样返回', () => {
  assert.equal(translate('zh', 'time.min', { n: 5 }), '5 分钟前');
  assert.equal(translate('en', 'time.min', { n: 5 }), '5 min ago');
  assert.equal(translate('en', 'status.sources', { ok: 9, total: 10 }), 'Sources 9/10 OK');
  assert.equal(translate('en', 'no.such.key'), 'no.such.key');
  assert.equal(translate('fr', 'time.now'), '刚刚');
});

test('代码和页面里用到的词典键都存在', () => {
  const used = new Set();
  // public/ 下有子目录（donate/ 放收款码图片），只看文件。
  for (const entry of readdirSync(publicDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const { name } = entry;
    const text = readFileSync(new URL(name, publicDir), 'utf8');
    if (name.endsWith('.js') && !name.startsWith('i18n-')) {
      // t('键') 以及 t(条件 ? '键' : '键') 两种写法。
      for (const match of text.matchAll(/\bt\(\s*'([\w.]+)'/g)) used.add(match[1]);
      for (const match of text.matchAll(/\bt\([^()']*\?\s*'([\w.]+)'\s*:\s*'([\w.]+)'/g)) used.add(match[1]).add(match[2]);
    }
    if (name.endsWith('.html')) {
      for (const match of text.matchAll(/data-i18n="([\w.]+)"/g)) used.add(match[1]);
      for (const match of text.matchAll(/data-i18n-attr="([^"]+)"/g)) {
        for (const pair of match[1].split(',')) used.add(pair.split(':')[1].trim());
      }
    }
  }
  assert.ok(used.size > 60, `只找到 ${used.size} 个键，提取规则可能失效了`);
  // 按 id 动态拼出来的键。
  for (const id of Object.keys(CATEGORIES)) used.add(`cat.${id}`);
  for (const id of FACTION_IDS) used.add(`faction.${id}`);
  for (const id of UNIT_TYPE_IDS) used.add(`unit.${id}`).add(`glyph.${id}`);
  for (const id of OVERLAY_KINDS) used.add(`overlay.${id}`);
  for (const id of CONFIDENCE_LEVELS) used.add(`conf.${id}`);

  const missing = [...used].filter((key) => !(key in zh));
  assert.deepEqual(missing, [], '词典里缺少这些键');
  const unused = Object.keys(zh).filter((key) => !used.has(key));
  assert.deepEqual(unused, [], '词典里有没用到的键');
});

test('地名、单位和信息源都有英文名', () => {
  const hasCjk = /[\u3400-\u9fff]/;
  for (const place of PLACES) assert.ok(place.nameEn && !hasCjk.test(place.nameEn), `地名缺英文：${place.id}`);
  const { units } = JSON.parse(readFileSync(new URL('units.json', configDir), 'utf8'));
  for (const unit of units) {
    assert.ok(unit.nameEn && !hasCjk.test(unit.nameEn), `单位缺英文名：${unit.id}`);
    if (unit.note) assert.ok(unit.noteEn && !hasCjk.test(unit.noteEn), `单位缺英文备注：${unit.id}`);
  }
  const { sources } = JSON.parse(readFileSync(new URL('sources.json', configDir), 'utf8'));
  for (const source of sources) assert.ok(!hasCjk.test(source.nameEn ?? source.name), `信息源缺英文名：${source.id}`);
});
