import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRequest, MAX_EVENTS_SENT, OUTPUT_SCHEMA, validateAnalysis } from '../src/analysis.js';

const event = (id, time, title = `报道 ${id}`) => ({
  id, time, title, summary: '', category: 'combat', link: `https://example.com/${id}`, publisher: '媒体', place: { name: '桃园' },
});
const EVENTS = [event('a1', '2027-01-02T03:00:00.000Z'), event('b2', '2027-01-02T01:00:00.000Z'), event('c3', '2027-01-01T20:00:00.000Z')];
const point = (lat, lon) => ({ lat, lon });
const overlay = (extra) => ({
  kind: 'zone', faction: 'pla', name: '区域', nameEn: 'Zone', note: '说明', noteEn: 'Note', confidence: 'medium', evidenceIds: ['a1'],
  points: [point(25, 121), point(25, 121.3), point(24.8, 121.2)], ...extra,
});

test('输出结构符合 API 对 JSON Schema 的限制', () => {
  const unsupported = ['minimum', 'maximum', 'multipleOf', 'maxItems', 'minItems', 'oneOf', 'not'];
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    for (const key of unsupported) assert.ok(!(key in node), `不支持的关键字：${key}`);
    if (node.type === 'object') {
      assert.equal(node.additionalProperties, false);
      assert.deepEqual(node.required, Object.keys(node.properties));
    }
    for (const value of Object.values(node)) walk(value);
  })(OUTPUT_SCHEMA);
});

test('buildRequest 只发送必要字段，并限制条数', () => {
  const many = Array.from({ length: MAX_EVENTS_SENT + 30 }, (_, index) => event(`e${index}`, '2027-01-02T00:00:00.000Z'));
  const { sent, body } = buildRequest({ events: many, model: 'test-model', now: Date.parse('2027-01-02T04:00:00Z') });
  assert.equal(sent.length, MAX_EVENTS_SENT);
  assert.equal(body.model, 'test-model');
  assert.equal(body.output_config.format.type, 'json_schema');
  const text = body.messages[0].content;
  assert.ok(text.includes('e0 | 2027-01-02T00:00Z | combat | 桃园 | 报道 e0'));
  assert.ok(!text.includes(`e${MAX_EVENTS_SENT} |`));
  assert.ok(!text.includes('https://example.com'), '不需要把链接发给模型');
});

test('validateAnalysis 丢弃没有依据、坐标越界或格式不对的标绘', () => {
  const line = [point(25.1, 121.0), point(24.9, 121.2)];
  const result = validateAnalysis(
    {
      assessment: '概述', assessmentEn: 'Summary',
      overlays: [
        overlay({ evidenceIds: ['a1', 'c3', 'a1'] }),
        overlay({ kind: 'front', points: line, evidenceIds: ['b2', 'c3'], faction: 'none', confidence: 'certain' }),
        overlay({ kind: 'front', points: line, evidenceIds: ['a1'] }),
        overlay({ kind: 'held', evidenceIds: ['a1', 'b2'] }),
        overlay({ kind: 'held', evidenceIds: ['a1'] }),
        overlay({ kind: 'held', evidenceIds: ['a1', 'b2'], faction: 'none' }),
        overlay({ evidenceIds: ['zz9'] }),
        overlay({ evidenceIds: [] }),
        overlay({ points: [point(25, 121), point(25, 121.3)] }),
        overlay({ points: [point(25, 121), point(40, 121.3), point(24.8, 121.2)] }),
        overlay({ points: [point(25, 121), point('x', 121.3), point(24.8, 121.2)] }),
        overlay({ kind: 'trench' }),
        null,
      ],
    },
    EVENTS,
  );
  assert.deepEqual(result.overlays.map(({ kind }) => kind), ['zone', 'front', 'held'], '占领区要有两条依据，还要写明占领方');
  assert.equal(result.dropped, 10);
  const [zone, front] = result.overlays;
  assert.equal(zone.origin, 'ai');
  assert.deepEqual(zone.points, [[25, 121], [25, 121.3], [24.8, 121.2]]);
  assert.deepEqual(zone.evidence.map((item) => item.link), ['https://example.com/a1', 'https://example.com/c3']);
  assert.equal(zone.asOf, '2027-01-02T03:00:00.000Z', 'asOf 取依据中最新一条报道的时间');
  assert.equal(front.faction, null);
  assert.equal(front.confidence, 'low', '无法识别的可信度按最低处理');
  assert.equal(front.asOf, '2027-01-02T01:00:00.000Z');
  assert.deepEqual(validateAnalysis('garbage', EVENTS), { summary: '', summaryEn: '', overlays: [], dropped: 0 });

  // 概述不截断：再长也完整保留。
  const long = '态势概述。'.repeat(2000);
  const longEn = 'Assessment sentence. '.repeat(2000).trim();
  const kept = validateAnalysis({ assessment: long, assessmentEn: longEn, overlays: [] }, EVENTS);
  assert.equal(kept.summary, long);
  assert.equal(kept.summaryEn, longEn);
});
