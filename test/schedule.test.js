import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createAggregator } from '../src/aggregator.js';

const HOUR = 3600000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const feed = () =>
  `<rss><channel><item><title>共機 12 架次擾台 逾越海峽中線</title><link>https://example.com/a</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;

/** 起一个本地信息源：/feed 返回一条报道，/fail 返回 500。 */
async function withLocalSource(path, run) {
  let hits = 0;
  const server = createServer((req, res) => {
    hits += 1;
    res.writeHead(req.url === '/feed' ? 200 : 500, { 'content-type': 'application/rss+xml' });
    res.end(req.url === '/feed' ? feed() : 'error');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const dir = mkdtempSync(join(tmpdir(), 'tsm-schedule-'));
  const sourcesFile = join(dir, 'sources.json');
  writeFileSync(sourcesFile, JSON.stringify({ sources: [{ id: 'local', name: '本地源', type: 'rss', url: `http://127.0.0.1:${server.address().port}${path}` }] }), 'utf8');
  try {
    await run({ sourcesFile, cacheFile: join(dir, 'state.json'), hits: () => hits });
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('按间隔反复抓取，每次成功都通知下游；重启后不额外抓取，并按新间隔安排下一次', async () => {
  await withLocalSource('/feed', async ({ sourcesFile, cacheFile, hits }) => {
    const updates = [];
    const first = createAggregator({ sourcesFile, cacheFile, intervalMs: 400, onUpdate: (state) => updates.push(state.updatedAt) });
    await first.start();
    await sleep(1500);
    first.stop();
    await sleep(300);
    assert.ok(updates.length >= 2 && updates.length <= 5, `抓取了 ${updates.length} 次`);
    assert.equal(new Set(updates).size, updates.length, '每次更新都是一份新的快照');
    assert.equal(first.getState().events.length, 1);

    // 停止后不再抓取。
    const afterStop = hits();
    await sleep(900);
    assert.equal(hits(), afterStop);

    // 重启并把间隔改成 1 小时：读回缓存，不抓取，下次更新 = 上次抓取 + 新间隔。
    const later = [];
    const second = createAggregator({ sourcesFile, cacheFile, intervalMs: HOUR, onUpdate: (state) => later.push(state.updatedAt) });
    await second.start();
    await sleep(600);
    second.stop();
    const state = second.getState();
    assert.equal(hits(), afterStop, '重启不应触发抓取');
    assert.equal(later.length, 0);
    assert.equal(state.events.length, 1);
    assert.equal(Date.parse(state.nextUpdateAt), Date.parse(state.updatedAt) + HOUR);
  });
});

test('整轮抓取全部失败时不通知下游，15 分钟后重试；重启后仍按重试时间走', async () => {
  await withLocalSource('/fail', async ({ sourcesFile, cacheFile, hits }) => {
    const updates = [];
    const first = createAggregator({ sourcesFile, cacheFile, intervalMs: 12 * HOUR, onUpdate: () => updates.push(1) });
    await first.start();
    await sleep(800);
    first.stop();
    const state = first.getState();
    assert.equal(hits(), 1);
    assert.equal(updates.length, 0, '没有新内容，不应触发 AI 分析');
    assert.equal(state.sources[0].ok, false);
    const wait = Date.parse(state.nextUpdateAt) - Date.parse(state.updatedAt);
    assert.ok(Math.abs(wait - 15 * 60000) < 2000, `重试间隔 ${wait}ms`);

    const second = createAggregator({ sourcesFile, cacheFile, intervalMs: 12 * HOUR });
    await second.start();
    await sleep(400);
    second.stop();
    assert.equal(hits(), 1, '重启不应立即重抓');
    assert.equal(Date.parse(second.getState().nextUpdateAt), Date.parse(state.updatedAt) + 15 * 60000);
  });
});
