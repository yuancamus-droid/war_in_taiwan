import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildEvents, cleanTitle, dedupeKey } from '../src/aggregator.js';
import { classify } from '../src/classify.js';
import { parseGdelt } from '../src/fetcher.js';
import { locate } from '../src/gazetteer.js';
import { parseFeed, safeUrl, toPlainText } from '../src/rss.js';

test('parseFeed 解析 RSS 2.0', () => {
  const xml = `<rss><channel><item>
    <title><![CDATA[共機 12 架次擾台 &amp; 國防部回應]]></title>
    <link>https://example.com/a?x=1&amp;y=2</link>
    <description>&lt;p&gt;內文 &lt;b&gt;摘要&lt;/b&gt;&lt;/p&gt;</description>
    <pubDate>Tue, 29 Dec 2026 01:15:57 GMT</pubDate>
    <source url="https://example.com">範例媒體</source>
  </item></channel></rss>`;
  assert.deepEqual(parseFeed(xml), [
    {
      title: '共機 12 架次擾台 & 國防部回應',
      link: 'https://example.com/a?x=1&y=2',
      summary: '內文 摘要',
      publishedAt: '2026-12-29T01:15:57.000Z',
      publisher: '範例媒體',
    },
  ]);
});

test('parseFeed 解析 Atom，并丢弃缺标题或链接不安全的条目', () => {
  const xml = `<feed>
    <entry><title>PLA drills near Taiwan</title><link rel="alternate" href="https://example.com/b"/><updated>2026-12-29T02:00:00Z</updated></entry>
    <entry><title>bad link</title><link href="javascript:alert(1)"/></entry>
    <entry><title></title><link href="https://example.com/c"/></entry>
  </feed>`;
  const items = parseFeed(xml);
  assert.equal(items.length, 1);
  assert.equal(items[0].link, 'https://example.com/b');
  assert.equal(items[0].publishedAt, '2026-12-29T02:00:00.000Z');
});

test('safeUrl 只放行 http/https；toPlainText 去掉标签', () => {
  assert.equal(safeUrl('javascript:alert(1)'), '');
  assert.equal(safeUrl('data:text/html,x'), '');
  assert.equal(safeUrl(' https://example.com/x '), 'https://example.com/x');
  assert.equal(toPlainText('<script>alert(1)</script>a&nbsp;b'), 'alert(1) a b');
});

test('parseGdelt 解析文章列表，非 JSON 时抛错', () => {
  const text = JSON.stringify({ articles: [{ title: ' Taiwan  tracks warships ', url: 'https://example.com/g', seendate: '20261229T011500Z', domain: 'example.com' }] });
  assert.deepEqual(parseGdelt(text), [
    { title: 'Taiwan tracks warships', link: 'https://example.com/g', summary: '', publishedAt: '2026-12-29T01:15:00.000Z', publisher: 'example.com' },
  ]);
  assert.throws(() => parseGdelt('<html>rate limited</html>'), /非 JSON/);
});

test('locate 取最具体的地名，并避开同名的舰名和电头', () => {
  assert.equal(locate('共機越過海峽中線 台海情勢升溫').id, 'median-line');
  assert.equal(locate('福建舰穿越台湾海峡').id, 'taiwan-strait');
  assert.equal(locate('Chinese warships spotted near Penghu in the Taiwan Strait').id, 'penghu');
  assert.equal(locate('國軍高階將領履新', '（中央社記者游凱翔台北28日電）國防部長期勉訓練'), null);
  assert.equal(locate('股市收盤上漲'), null);
  assert.equal(locate('中国科考船吕宋海峡作业2年翻6倍').id, 'bashi');
  assert.equal(locate('Taiwan detects 37 Chinese aircraft near island').id, 'around-taiwan');
  assert.equal(locate('PLA drills around Taiwan reach Kinmen').id, 'kinmen');
});

test('classify 归类、提取数量，并过滤无关报道', () => {
  const air = classify('國防部：共機 12 架次、共艦 6 艘 持續在台海周邊活動');
  assert.equal(air.category, 'air');
  assert.equal(air.severity, 2);
  assert.deepEqual(air.metrics, { aircraft: 12, vessels: 6 });
  assert.ok(air.factions.includes('pla') && air.factions.includes('roc'));

  assert.equal(classify('解放軍在台灣周邊展開聯合軍演').category, 'exercise');
  assert.equal(classify('Taiwan says Chinese missile shot down near Kinmen').category, 'combat');
  assert.equal(classify('Taiwan reports 9 PLA aircraft near the island').metrics.aircraft, 9);
  assert.equal(classify('Taiwan recovers a suspected Chinese underwater drone from a Penghu beach').category, 'naval');
  // 军事词汇只出现在摘要里时不算。
  assert.equal(classify('立委辦公室遭搜索 涉收中共資金', '台北地檢署表示，現場一度封鎖'), null);
  assert.equal(classify('台北股市收盤上漲'), null);
  assert.equal(classify('Motorcyclist dies in crash in Taipei'), null);
});

test('classify 把其他战场的报道降为背景', () => {
  const cuba = classify('U.S. airstrikes on Cuba raise questions over Taiwan defense');
  assert.equal(cuba.category, 'context');
  assert.equal(cuba.severity, 1);
  assert.ok(cuba.factions.includes('us'));
  // 单独的 “strike” 也可能指罢工，不算军事关键词，这类标题直接过滤。
  assert.equal(classify('US strike on Cuba tests China support, raises Taiwan questions'), null);
  // 与台海无关的其他战场报道同样过滤。
  assert.equal(classify('俄導彈被芬蘭擊落 普京稱技術故障'), null);
});

test('cleanTitle 与 dedupeKey', () => {
  assert.equal(cleanTitle('中共解放軍臺海周邊海、空域動態 - Yahoo新聞', 'Yahoo新聞'), '中共解放軍臺海周邊海、空域動態');
  assert.equal(cleanTitle('標題 - 其他', 'Yahoo新聞'), '標題 - 其他');
  assert.equal(dedupeKey('Taiwan: PLA drills!'), dedupeKey('taiwan pla drills'));
});

test('buildEvents 去重、合并信息源、过滤过期和无关条目', () => {
  const now = Date.parse('2026-12-29T03:00:00Z');
  const item = (title, publishedAt, publisher = '') => ({ title, link: 'https://example.com/x', summary: '', publishedAt, publisher });
  const events = buildEvents(
    [
      { source: { id: 'a', name: '源 A' }, items: [
        item('共機 12 架次擾台 逾越海峽中線 - 媒體甲', '2026-12-29T01:00:00Z', '媒體甲'),
        item('台北股市收盤上漲', '2026-12-29T02:00:00Z'),
        item('解放軍在台灣周邊軍演', '2026-12-20T00:00:00Z'),
      ] },
      { source: { id: 'b', name: '源 B' }, items: [
        item('共機12架次擾台，逾越海峽中線', '2026-12-29T01:30:00Z'),
        item('Taiwan tracks 5 Chinese warships near Penghu', null),
      ] },
    ],
    now,
  );
  assert.equal(events.length, 2);
  const merged = events.find((event) => event.category === 'air');
  assert.deepEqual(merged.sources, ['源 A', '源 B']);
  assert.equal(merged.title, '共機 12 架次擾台 逾越海峽中線');
  assert.equal(merged.place.id, 'median-line');
  assert.equal(merged.timeIsExact, true);
  const undated = events.find((event) => event.place?.id === 'penghu');
  assert.equal(undated.timeIsExact, false);
  assert.equal(undated.time, new Date(now).toISOString());
  assert.equal(undated.metrics.vessels, 5);
});
