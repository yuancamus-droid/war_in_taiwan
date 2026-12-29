import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAnalyst } from '../src/analyst.js';

const HOUR = 3600000;
const event = (id, time) => ({ id, time, title: `报道 ${id}`, summary: '', category: 'combat', link: `https://example.com/${id}`, publisher: '媒体', place: null });
const EVENTS = [event('a1', '2027-01-02T03:00:00.000Z'), event('b2', '2027-01-02T01:00:00.000Z')];
const GOOD = {
  assessment: '概述', assessmentEn: 'Summary',
  overlays: [{
    kind: 'zone', faction: 'pla', name: '区域', nameEn: 'Zone', note: '', noteEn: '', confidence: 'medium', evidenceIds: ['a1'],
    points: [{ lat: 25, lon: 121 }, { lat: 25, lon: 121.3 }, { lat: 24.8, lon: 121.2 }],
  }],
};
const reply = (result, stop = 'end_turn') => ({
  body: { stop_reason: stop, content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: JSON.stringify(result) }], usage: { input_tokens: 1200, output_tokens: 300 } },
});
// 三份先后到来的新闻快照，用更新时间区分。
const NEWS_1 = '2027-01-02T04:00:00.000Z';
const NEWS_2 = '2027-01-02T16:00:00.000Z';
const NEWS_3 = '2027-01-03T04:00:00.000Z';

/** 用假的 fetch 和假的时钟搭一个分析器，不访问网络。 */
function setup(responses) {
  const dir = mkdtempSync(join(tmpdir(), 'tsm-analyst-'));
  const calls = [];
  const logs = [];
  const clock = { now: Date.parse(NEWS_1) };
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), headers: init.headers });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200 });
  };
  const make = (apiKey = 'test-key') =>
    createAnalyst({ apiKey, model: 'test-model', intervalMs: 12 * HOUR, cacheFile: join(dir, 'analysis.json'), log: (line) => logs.push(line), fetchImpl, now: () => clock.now });
  return { dir, calls, logs, clock, make, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test('没有密钥时不发任何请求', async () => {
  const ctx = setup([]);
  const analyst = ctx.make('');
  await analyst.start();
  assert.equal(await analyst.maybeRun(EVENTS, NEWS_1), false);
  assert.equal(ctx.calls.length, 0);
  assert.deepEqual(analyst.publicView(NEWS_2), { enabled: false, status: null, lastRunAt: null, nextRunAt: null, model: null, expired: false, summary: '', summaryEn: '', overlays: [] });
  ctx.cleanup();
});

test('每份新闻只分析一次：新闻更新才再次调用，重启不会重复调用', async () => {
  const ctx = setup([reply(GOOD), reply(GOOD)]);
  const analyst = ctx.make();
  await analyst.start();
  assert.equal(await analyst.maybeRun([], NEWS_1), false, '没有报道时不调用');
  assert.equal(await analyst.maybeRun(EVENTS, null), false, '新闻还没抓到时不调用');
  assert.equal(await analyst.maybeRun(EVENTS, NEWS_1), true);
  assert.equal(ctx.calls.length, 1);
  assert.equal(ctx.calls[0].url, 'https://api.anthropic.com/v1/messages');
  assert.equal(ctx.calls[0].headers.authorization, 'Bearer test-key');
  assert.ok(ctx.calls[0].headers['anthropic-version']);

  const view = analyst.publicView(NEWS_2);
  assert.equal(view.status, 'ok');
  assert.equal(view.overlays.length, 1);
  assert.equal(view.summaryEn, 'Summary');
  assert.equal(view.nextRunAt, NEWS_2, '下次分析的时间就是新闻的下次更新时间');
  assert.ok(!JSON.stringify(view).includes('test-key'));
  assert.ok(!readFileSync(join(ctx.dir, 'analysis.json'), 'utf8').includes('test-key'), '密钥不能写进缓存文件');
  assert.ok(!ctx.logs.join('\n').includes('test-key'), '密钥不能出现在日志里');

  // 同一份新闻：定时检查再问多少遍、重启多少次，都不会再调用。
  ctx.clock.now += 5 * HOUR;
  assert.equal(await analyst.maybeRun(EVENTS, NEWS_1), false);
  const restarted = ctx.make();
  await restarted.start();
  assert.equal(restarted.publicView(NEWS_2).overlays.length, 1, '重启后读回上次的结果');
  assert.equal(await restarted.maybeRun(EVENTS, NEWS_1), false);
  assert.equal(ctx.calls.length, 1);

  // 新闻更新了：立即随之分析。
  ctx.clock.now = Date.parse(NEWS_2);
  assert.equal(await restarted.maybeRun(EVENTS, NEWS_2), true);
  assert.equal(ctx.calls.length, 2);
  ctx.cleanup();
});

test('两次调用之间至少隔半小时，防止异常情况下连续计费', async () => {
  const ctx = setup([reply(GOOD), reply(GOOD)]);
  const analyst = ctx.make();
  await analyst.start();
  await analyst.maybeRun(EVENTS, NEWS_1);
  ctx.clock.now += 10 * 60 * 1000;
  assert.equal(await analyst.maybeRun(EVENTS, '2027-01-02T04:10:00.000Z'), false);
  ctx.clock.now += 25 * 60 * 1000;
  assert.equal(await analyst.maybeRun(EVENTS, '2027-01-02T04:10:00.000Z'), true, '间隔过后由定时检查补上');
  assert.equal(ctx.calls.length, 2);
  ctx.cleanup();
});

test('失败时保留上次结果；未计费的失败一小时后重试，可能已计费的等下一次新闻更新', async () => {
  const ctx = setup([
    reply(GOOD),
    { status: 401, body: { error: { message: 'invalid api key' } } },
    reply(GOOD, 'max_tokens'),
    Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }),
  ]);
  const analyst = ctx.make();
  await analyst.start();
  await analyst.maybeRun(EVENTS, NEWS_1);

  // 第二份新闻：密钥无效，没有计费。
  ctx.clock.now = Date.parse(NEWS_2);
  assert.equal(await analyst.maybeRun(EVENTS, NEWS_2), true);
  assert.equal(analyst.publicView(NEWS_3).status, 'error');
  assert.equal(analyst.publicView(NEWS_3).overlays.length, 1, '失败时保留上次的标绘');
  assert.equal(analyst.publicView(NEWS_3).nextRunAt, '2027-01-02T17:00:00.000Z', '显示的是重试时间');
  ctx.clock.now += 0.5 * HOUR;
  assert.equal(await analyst.maybeRun(EVENTS, NEWS_2), false);
  ctx.clock.now += 0.6 * HOUR;
  assert.equal(await analyst.maybeRun(EVENTS, NEWS_2), true, '一小时后用同一份新闻重试');
  assert.equal(ctx.calls.length, 3);

  // 重试的回答被截断：可能已计费，同一份新闻不再重试。
  ctx.clock.now += 3 * HOUR;
  assert.equal(await analyst.maybeRun(EVENTS, NEWS_2), false);
  assert.equal(ctx.calls.length, 3);

  // 第三份新闻到来时照常分析；这次网络不通，同样记为失败。
  ctx.clock.now = Date.parse(NEWS_3) + HOUR;
  assert.equal(analyst.publicView(null).expired, true, '超过两个周期没有成功分析，旧标绘不再显示');
  assert.deepEqual(analyst.publicView(null).overlays, []);
  assert.equal(await analyst.maybeRun(EVENTS, NEWS_3), true);
  assert.equal(ctx.calls.length, 4);
  assert.equal(analyst.publicView(null).status, 'error');
  ctx.cleanup();
});
