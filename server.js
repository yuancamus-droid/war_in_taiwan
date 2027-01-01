// 台海态势地图服务器：提供静态页面和 /state.json 接口，零第三方运行时依赖。
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { cp, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAggregator, writeJsonAtomic } from './src/aggregator.js';
import { createAnalyst } from './src/analyst.js';
import { CATEGORIES } from './src/classify.js';
import { loadEnv } from './src/env.js';
import { sanitizeDonation, sanitizeOverlays, sanitizeUnits } from './src/siteconfig.js';

const ROOT = fileURLToPath(new URL('.', import.meta.url));
// .env 必须在读取任何环境变量之前加载。它在项目根目录，不在 public/ 下，不会被当作静态文件发出去。
const envFile = loadEnv(join(ROOT, '.env'));
const LEAFLET_DIR = join(ROOT, 'node_modules', 'leaflet', 'dist');
// 网页、配置和缓存目录可以用环境变量改到别处，便于同时运行多份互不干扰的实例。
const PUBLIC_DIR = process.env.PUBLIC_DIR ? resolve(process.env.PUBLIC_DIR) : join(ROOT, 'public');
const CONFIG_DIR = process.env.CONFIG_DIR ? resolve(process.env.CONFIG_DIR) : join(ROOT, 'config');
const DATA_DIR = process.env.DATA_DIR ? resolve(process.env.DATA_DIR) : join(ROOT, 'data', 'cache');

const PORT = Number(process.env.PORT) || 5173;
// 默认只监听本机；需要局域网访问时设置 HOST=0.0.0.0。
const HOST = process.env.HOST || '127.0.0.1';
// 新闻和 AI 态势分析共用同一个更新间隔：新闻每更新一次，战线随之分析一次。默认 12 小时，即每天两次。
const INTERVAL_MS = Math.min(168, Math.max(1, Number(process.env.UPDATE_HOURS) || 12)) * 60 * 60 * 1000;
// 一次性模式：node server.js --snapshot <目录>，见文件末尾。
const SNAPSHOT = process.argv[2] === '--snapshot';
// 定时检查当前这份新闻是否还没分析过（刚启用密钥，或上次调用失败待重试）；已经分析过就什么都不做。
const ANALYSIS_CHECK_MS = 10 * 60 * 1000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const SECURITY_HEADERS = {
  'content-security-policy':
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

const log = (line) => console.log(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${line}`);

// AI 态势分析：只有设置了 ANTHROPIC_API_KEY 才会启用。密钥只从环境变量读取，不写入任何文件，也不会发给浏览器。
const analyst = createAnalyst({
  apiKey: process.env.ANTHROPIC_API_KEY?.trim(),
  model: process.env.ANALYSIS_MODEL || 'claude-opus-5-6',
  intervalMs: INTERVAL_MS,
  cacheFile: join(DATA_DIR, 'analysis.json'),
  baseUrl: process.env.ANTHROPIC_BASE_URL || undefined,
  log,
});

const aggregator = createAggregator({
  sourcesFile: join(CONFIG_DIR, 'sources.json'),
  cacheFile: join(DATA_DIR, 'state.json'),
  intervalMs: INTERVAL_MS,
  log,
  // 每轮抓取后问一下是否到了分析时间；没到时间时什么都不做。网页上的“立即刷新”不会额外触发分析。
  // 新闻每成功更新一次，就用最新的报道重新分析一次战线，两者频率一致。
  // 一次性模式自己在确认抓到内容之后才分析，这里不触发。
  onUpdate: (state) => {
    if (!SNAPSHOT) void analyst.maybeRun(state.events, state.updatedAt);
  },
});

const configProblems = new Map();
const lastGoodConfig = new Map();

/**
 * 每次请求都重新读取，手动编辑配置文件后无需重启。
 * 文件缺失或 JSON 写错时沿用上一次读取成功的内容（启动后从未成功过则为 null），
 * 这样编辑到一半的笔误不会让战线从地图上消失。问题只在出现和变化时记一次日志，不刷屏。
 */
async function readConfig(name) {
  try {
    const parsed = JSON.parse(await readFile(join(CONFIG_DIR, name), 'utf8'));
    if (configProblems.delete(name)) log(`${name} 已恢复正常`);
    lastGoodConfig.set(name, parsed);
    return parsed;
  } catch (error) {
    if (configProblems.get(name) !== error.message) log(`${name} 读取失败：${error.message}`);
    configProblems.set(name, error.message);
    return lastGoodConfig.get(name) ?? null;
  }
}

let buildCache = { at: 0, id: '' };

/** 前端文件的版本标识：public/ 下任何文件被修改后都会变化，已经打开的页面据此提示“有新版本”。 */
async function buildId() {
  if (Date.now() - buildCache.at < 5000) return buildCache.id;
  const entries = (await readdir(PUBLIC_DIR, { withFileTypes: true })).filter((entry) => entry.isFile());
  const parts = await Promise.all(entries.map(async (entry) => `${entry.name}:${(await stat(join(PUBLIC_DIR, entry.name))).mtimeMs}`));
  buildCache = { at: Date.now(), id: createHash('sha1').update(parts.sort().join('|')).digest('hex').slice(0, 12) };
  return buildCache.id;
}

function sendJson(res, status, body) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': MIME['.json'], 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function publicState() {
  const state = aggregator.getState();
  const [units, overlays, site] = await Promise.all([readConfig('units.json'), readConfig('overlays.json'), readConfig('site.json')]);
  const { overlays: aiOverlays, ...analysis } = analyst.publicView(state.nextUpdateAt);
  return {
    ...state,
    serverTime: new Date().toISOString(),
    // 定时任务每次检出，文件修改时间都会变；在那里用提交号，免得每轮都提示“有新版本”。
    build: process.env.GITHUB_SHA?.slice(0, 12) || (await buildId()),
    categories: Object.keys(CATEGORIES),
    units: sanitizeUnits(units),
    // 手工标绘在前，AI 推断的在后；后者带有 origin: 'ai'，页面上会分开标注。
    overlays: [...sanitizeOverlays(overlays), ...aiOverlays],
    analysis,
    donation: sanitizeDonation(site),
    // 哪些配置文件读不出来，页面上会提示，免得维护者以为改动已经生效。
    configErrors: [...configProblems.keys()],
    events: state.events.map(({ key, ...event }) => event),
  };
}

async function serveFile(res, baseDir, relativePath, method) {
  const target = normalize(join(baseDir, relativePath));
  // 防止 ../ 路径穿越到目录之外。
  if (target !== baseDir && !target.startsWith(baseDir + sep)) return false;
  const info = await stat(target).catch(() => null);
  if (!info?.isFile()) return false;
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'content-type': MIME[extname(target).toLowerCase()] ?? 'application/octet-stream',
    'content-length': info.size,
    'cache-control': baseDir === LEAFLET_DIR ? 'public, max-age=86400' : 'no-cache',
  });
  if (method === 'HEAD') res.end();
  else createReadStream(target).pipe(res);
  return true;
}

async function handle(req, res) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  let path;
  try {
    path = decodeURIComponent(url.pathname);
  } catch {
    return sendJson(res, 400, { error: '请求路径无效' });
  }

  // /state.json 是页面实际读取的地址，静态部署时它是一个真实文件；/api/state 是旧地址，保留兼容。
  if ((path === '/state.json' || path === '/api/state') && req.method === 'GET') return sendJson(res, 200, await publicState());

  if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: '不支持的请求方法' });

  const served = path.startsWith('/vendor/leaflet/')
    ? await serveFile(res, LEAFLET_DIR, path.slice('/vendor/leaflet/'.length), req.method)
    : await serveFile(res, PUBLIC_DIR, path === '/' ? 'index.html' : path.slice(1), req.method);
  if (!served) sendJson(res, 404, { error: '未找到' });
}

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    log(`请求处理出错：${error.message}`);
    if (!res.headersSent) sendJson(res, 500, { error: '服务器内部错误' });
    else res.end();
  });
});

// 一次性模式：抓一轮、分析一次，把整个站点写成静态文件后退出，不监听端口。
// 给定时任务用（GitHub Actions，或本机的任务计划）。任何一步不对就以退出码 1 结束、不写快照，线上保留上一版。
// 不调用 process.exit()：Windows 上请求还没收尾时强行退出，进程会崩溃。
if (SNAPSHOT) {
  const dir = resolve(process.argv[3] ?? 'dist');
  try {
    await analyst.start();
    // 先查配置：写错了就在抓取和计费之前停下。
    await Promise.all(['sources.json', 'units.json', 'overlays.json', 'site.json'].map(readConfig));
    if (configProblems.size) throw new Error(`配置文件有误：${[...configProblems.keys()].join('、')}`);
    const begun = Date.now();
    await aggregator.load();
    const { updatedAt, sources, events } = await aggregator.refresh();
    if (!(Date.parse(updatedAt) >= begun) || !sources.some((source) => source.ok && source.count > 0)) throw new Error('没有任何信息源抓到内容');
    await analyst.maybeRun(events, updatedAt);
    // 快照不带 serverTime：它会停在生成的那一刻，页面改用访客自己的时钟。
    const { serverTime, ...state } = await publicState();
    await cp(PUBLIC_DIR, dir, { recursive: true });
    await cp(LEAFLET_DIR, join(dir, 'vendor', 'leaflet'), { recursive: true, filter: (file) => !/-src\.|\.map$/.test(basename(file)) });
    await writeJsonAtomic(join(dir, 'state.json'), state);
    // Cloudflare Pages 按这个文件给所有响应加上与本服务器相同的安全头。
    // 地图图片很少变，让浏览器留一天，来回拖动时不用每张再问一遍。
    await writeFile(join(dir, '_headers'), `/*\n${Object.entries(SECURITY_HEADERS).map(([name, value]) => `  ${name}: ${value}\n`).join('')}/maps/*\n  cache-control: public, max-age=86400\n`);
    log(`快照已写入 ${dir}：${state.events.length} 条事件`);
  } catch (error) {
    log(`快照未生成：${error.message}`);
    process.exitCode = 1;
  }
} else server.listen(PORT, HOST, () => {
  log(`台海态势地图已启动：http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  log(`更新间隔：${INTERVAL_MS / 3600000} 小时（新闻与 AI 态势分析同步）`);
  const retired = ['REFRESH_SECONDS', 'ANALYSIS_HOURS'].filter((name) => process.env[name]);
  if (retired.length) log(`${retired.join('、')} 已不再使用，更新频率请改用 UPDATE_HOURS 设置`);
  // 只打印变量名，不打印值。
  log(envFile.found ? `.env 已加载，采用其中 ${envFile.applied.length} 项设置${envFile.applied.length ? `：${envFile.applied.join('、')}` : ''}` : '未找到 .env 文件，只使用系统环境变量');
  if (envFile.kept.length) log(`以下变量在系统环境中已有不同的值，.env 中的值被忽略：${envFile.kept.join('、')}`);
  // 先读回上次的分析结果和调用时间，再开始抓取，重启后不会重复调用 API。
  analyst
    .start()
    .then(() => aggregator.start())
    .then(() => {
      const check = () => {
        const { events, updatedAt } = aggregator.getState();
        void analyst.maybeRun(events, updatedAt);
      };
      // 启动时先问一次：刚在 .env 里填好密钥并重启的话，不用等到下一次新闻更新。
      check();
      setInterval(check, ANALYSIS_CHECK_MS).unref();
    });
});
