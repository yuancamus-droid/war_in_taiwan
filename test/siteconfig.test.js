import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { sanitizeDonation, sanitizeOverlays, sanitizeUnits } from '../src/siteconfig.js';

const config = (name) => JSON.parse(readFileSync(new URL(`../config/${name}`, import.meta.url), 'utf8'));

test('sanitizeUnits 丢弃格式不对的条目，保留双语字段', () => {
  const units = sanitizeUnits({
    units: [
      { id: 'a', name: '甲', nameEn: 'A', faction: 'roc', type: 'air', lat: 24, lon: 121, note: '注', noteEn: 'note' },
      { id: 'b', name: '乙', faction: 'xx', type: 'air', lat: 24, lon: 121 },
      { id: 'c', name: '丙', faction: 'pla', type: 'air', lat: 'north', lon: 121 },
      { id: 'd', name: '丁', faction: 'pla', type: 'air', lat: 95, lon: 121 },
      null,
    ],
  });
  assert.deepEqual(units, [{ id: 'a', name: '甲', nameEn: 'A', faction: 'roc', type: 'air', lat: 24, lon: 121, note: '注', noteEn: 'note' }]);
  assert.deepEqual(sanitizeUnits(null), []);
  assert.equal(sanitizeUnits(config('units.json')).length, config('units.json').units.length);
});

test('sanitizeOverlays 校验类型、点数和坐标', () => {
  const line = [[24.9, 121.1], [24.7, 121.0]];
  const overlays = sanitizeOverlays({
    overlays: [
      { id: 'f1', kind: 'front', faction: 'pla', name: '战线', nameEn: 'Front', asOf: '2027-01-01T08:00:00+08:00', source: '来源', sourceUrl: 'https://example.com/a', points: line },
      { kind: 'zone', points: [[24, 120], [24, 121], [23, 121]], faction: 'nobody', sourceUrl: 'javascript:alert(1)', asOf: 'yesterday' },
      { kind: 'zone', points: line },
      { kind: 'held', points: [[24, 120], [24, 121], [23, 121]] },
      { kind: 'held', faction: 'pla', points: line },
      { kind: 'held', faction: 'pla', points: [[24, 120], [24, 121], [23, 121]] },
      { kind: 'front', points: [[24.9, 121.1]] },
      { kind: 'front', points: [[24.9, 121.1], [200, 300]] },
      { kind: 'front', points: [[24.9, 121.1], [24.7]] },
      { kind: 'trench', points: line },
      { kind: 'advance', points: 'nope' },
      'garbage',
    ],
  });
  assert.deepEqual(overlays.map(({ kind }) => kind), ['front', 'zone', 'held']);
  assert.deepEqual(overlays[0], {
    id: 'f1', kind: 'front', faction: 'pla', name: '战线', nameEn: 'Front', note: '', noteEn: '',
    asOf: '2027-01-01T00:00:00.000Z', source: '来源', sourceUrl: 'https://example.com/a', points: line,
  });
  assert.equal(overlays[1].id, 'overlay-1');
  assert.equal(overlays[1].faction, null);
  assert.equal(overlays[1].sourceUrl, '');
  assert.equal(overlays[1].asOf, null);
  assert.deepEqual(sanitizeOverlays(undefined), []);
  assert.deepEqual(sanitizeOverlays({ overlays: {} }), []);
});

test('仓库自带的配置不含战线；赞助要么关闭，要么每条收款方式都有效', () => {
  assert.deepEqual(sanitizeOverlays(config('overlays.json')), []);
  const raw = config('site.json').donation;
  const donation = sanitizeDonation(config('site.json'));
  if (raw.enabled !== true) {
    assert.equal(donation, null);
    return;
  }
  // 启用时不能有被校验丢弃的条目，否则页面上会悄悄少一种收款方式。
  assert.ok(donation, '已启用赞助，但没有任何有效的收款方式');
  assert.equal(donation.methods.length, raw.methods.length);
  for (const method of donation.methods.filter((entry) => entry.type === 'link')) assert.ok(method.value.startsWith('https://'));
});

test('sanitizeDonation 只在启用且有有效收款方式时返回内容', () => {
  const methods = [
    { type: 'link', label: '爱发电', labelEn: 'Afdian', value: 'https://example.com/pay' },
    { type: 'link', label: '不安全', value: 'http://example.com/pay' },
    { type: 'link', label: '脚本', value: 'javascript:alert(1)' },
    { type: 'address', label: 'USDT', value: ' TXabc123 ', note: '仅限 TRC20', noteEn: 'TRC20 only' },
    { type: 'address', label: '空地址', value: '  ' },
    { type: 'qr', label: '微信', value: '/donate/wechat.png' },
    { type: 'qr', label: '外链图', value: 'https://evil.example/qr.png' },
    { type: 'qr', label: '穿越', value: '/donate/../app.js' },
    { type: 'link', value: 'https://example.com/no-label' },
    { type: 'cash', label: '现金', value: 'x' },
  ];
  assert.equal(sanitizeDonation({ donation: { enabled: false, methods } }), null);
  assert.equal(sanitizeDonation({ donation: { enabled: 'true', methods } }), null);
  assert.equal(sanitizeDonation({ donation: { enabled: true, methods: [] } }), null);
  assert.equal(sanitizeDonation({ donation: { enabled: true, methods: [methods[1], methods[2]] } }), null);
  assert.equal(sanitizeDonation(null), null);

  const donation = sanitizeDonation({ donation: { enabled: true, message: '谢谢', messageEn: 'Thanks', methods } });
  assert.equal(donation.message, '谢谢');
  assert.equal(donation.messageEn, 'Thanks');
  assert.deepEqual(donation.methods, [
    { type: 'link', label: '爱发电', labelEn: 'Afdian', value: 'https://example.com/pay', note: '', noteEn: '' },
    { type: 'address', label: 'USDT', labelEn: '', value: 'TXabc123', note: '仅限 TRC20', noteEn: 'TRC20 only' },
    { type: 'qr', label: '微信', labelEn: '', value: '/donate/wechat.png', note: '', noteEn: '' },
  ]);
});
