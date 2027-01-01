import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const feed = () =>
  `<rss><channel><item><title>共機 12 架次擾台 逾越海峽中線</title><link>https://example.com/a</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`;
const ANALYSIS = { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ assessment: '概述', assessmentEn: 'Summary', overlays: [] }) }], usage: {} };

/**
 * 起一个本地服务器，同时充当信息源（/feed 返回一条报道，其他路径返回一页网页）和假的 Claude 接口（POST），
 * 再用临时的配置和缓存目录运行一次性模式。不访问外网，也不会调用真正的付费接口。
 */
async function withSite(apiKey, body) {
  const hits = { source: 0, api: 0 };
  const server = createServer((req, res) => {
    hits[req.method === 'POST' ? 'api' : 'source'] += 1;
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(req.method === 'POST' ? JSON.stringify(ANALYSIS) : req.url === '/feed' ? feed() : '<html><body>Just a moment...</body></html>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = mkdtempSync(join(tmpdir(), 'tsm-snapshot-'));
  const out = join(dir, 'dist');
  cpSync(join(ROOT, 'config'), join(dir, 'config'), { recursive: true });
  // 地图图片约 1 GB，测试不带，只放一个假文件。
  const site = join(dir, 'public');
  cpSync(join(ROOT, 'public'), site, { recursive: true, filter: (path) => path !== join(ROOT, 'public', 'maps') });
  mkdirSync(join(site, 'maps', 'relief'), { recursive: true });
  writeFileSync(join(site, 'maps', 'relief', 'test.webp'), '');
  // 系统环境优先于 .env，所以这里给的密钥（空，或假的）一定生效。
  const env = { ...process.env, PUBLIC_DIR: site, CONFIG_DIR: join(dir, 'config'), DATA_DIR: join(dir, 'cache'), ANTHROPIC_API_KEY: apiKey, ANTHROPIC_BASE_URL: base, UPDATE_HOURS: '12', GITHUB_SHA: '' };
  try {
    await body({
      dir,
      out,
      hits,
      point: (...paths) =>
        writeFileSync(join(dir, 'config', 'sources.json'), JSON.stringify({ sources: paths.map((path, index) => ({ id: `s${index}`, name: `本地源 ${index}`, type: 'rss', url: base + path })) })),
      run: () => promisify(execFile)(process.execPath, ['server.js', '--snapshot', out], { cwd: ROOT, env }),
      published: () => JSON.parse(readFileSync(join(out, 'state.json'), 'utf8')),
    });
  } finally {
    server.closeAllConnections();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

test('一次性模式：每次都抓取并写出静态站点；信息源只返回网页时退出码 1，不覆盖上一份快照', async () => {
  await withSite('', async ({ dir, out, hits, point, run, published }) => {
    point('/feed');
    await run();
    const first = published();
    assert.equal(first.events.length, 1);
    assert.equal(first.events[0].key, undefined, '内部用的去重键不应发布');
    assert.equal('serverTime' in first, false, '快照不应带 serverTime');
    assert.equal(first.intervalMs, 12 * 3600000);
    assert.ok(first.build, '应有版本标识');
    assert.ok(first.units.length > 0, '单位清单应合并进快照');
    assert.equal(first.analysis.enabled, false);
    for (const file of ['index.html', 'app.js', 'maps/relief/test.webp', 'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css', 'vendor/leaflet/images/marker-icon.png']) {
      assert.ok(existsSync(join(out, file)), `缺少 ${file}`);
    }
    assert.equal(existsSync(join(out, 'vendor/leaflet/leaflet-src.js')), false);
    assert.match(readFileSync(join(out, '_headers'), 'utf8'), /^\/\*\n  content-security-policy: default-src 'self'[^]*\n\/maps\/\*\n  cache-control: public, max-age=86400\n$/);

    // 离预定的下次更新还有 12 小时，一次性模式照样抓取。
    await run();
    assert.equal(hits.source, 2);
    const second = published();
    assert.notEqual(second.updatedAt, first.updatedAt);

    point('/blocked');
    await assert.rejects(run(), (error) => error.code === 1 && /快照未生成/.test(error.stdout));
    assert.equal(hits.source, 3);
    assert.equal(published().updatedAt, second.updatedAt, '失败时不应改动已有快照');

    // 配置写错时在抓取之前就停下。
    point('/feed');
    writeFileSync(join(dir, 'config', 'units.json'), '{');
    await assert.rejects(run(), (error) => error.code === 1 && /units\.json/.test(error.stdout));
    assert.equal(hits.source, 3, '配置有误时不应抓取');
    writeFileSync(join(dir, 'config', 'units.json'), '{"units":[]}');
    writeFileSync(join(dir, 'config', 'sources.json'), '{');
    await assert.rejects(run(), (error) => error.code === 1 && /sources\.json/.test(error.stdout));
    assert.equal(hits.api, 0);
  });
});

test('一次性模式：确认抓到内容之后才调用一次 AI 分析，结果写进快照', async () => {
  await withSite('test-key', async ({ out, hits, point, run, published }) => {
    point('/blocked', '/blocked');
    await assert.rejects(run(), (error) => error.code === 1);
    assert.equal(hits.api, 0, '没抓到内容时不应调用付费接口');
    assert.equal(existsSync(out), false);

    point('/feed', '/blocked');
    await run();
    assert.equal(hits.api, 1);
    const state = published();
    assert.deepEqual(state.sources.map((source) => source.ok), [true, false]);
    assert.equal(state.analysis.status, 'ok');
    assert.ok(state.analysis.lastRunAt);
    assert.equal(state.analysis.summary, '概述');
  });
});
