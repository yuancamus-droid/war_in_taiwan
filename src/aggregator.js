// 聚合器：定时抓取全部信息源，归类、定位、去重后保存为一份态势快照。
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { classify } from './classify.js';
import { describeError, fetchSource } from './fetcher.js';
import { locate } from './gazetteer.js';

export const MAX_AGE_MS = 72 * 60 * 60 * 1000;
export const MAX_EVENTS = 400;
// 整轮抓取一个信息源都没成功（多半是网络不通）时，不等满一个周期，过这么久就重试。
const RETRY_MS = 15 * 60 * 1000;

/** Google 新闻的标题带有“ - 媒体名”后缀，去掉它。 */
export function cleanTitle(title, publisher) {
  const suffix = publisher ? ` - ${publisher}` : '';
  return suffix && title.endsWith(suffix) ? title.slice(0, -suffix.length).trim() : title;
}

/** 去重用的键：忽略大小写、空白和标点。 */
export function dedupeKey(title) {
  return title.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}

const hash = (text) => createHash('sha1').update(text).digest('hex').slice(0, 12);

/**
 * 把各信息源的原始条目转换成事件列表（纯函数，便于测试）。
 * @param {{source: {id: string, name: string}, items: object[]}[]} batches
 * @param {number} now 当前时间戳
 * @param {Map<string, string>} firstSeen 去重键 -> 首次发现时间
 */
export function buildEvents(batches, now, firstSeen = new Map()) {
  const byKey = new Map();
  for (const { source, items } of batches) {
    for (const item of items) {
      const title = cleanTitle(item.title, item.publisher);
      // Google 新闻的摘要只是标题的重复，没有信息量。
      const summary = item.summary.startsWith(title.slice(0, 20)) ? '' : item.summary;
      const tags = classify(title, summary);
      if (!tags) continue;

      const key = dedupeKey(title);
      const seenAt = firstSeen.get(key) ?? new Date(now).toISOString();
      const time = item.publishedAt ?? seenAt;
      const age = now - Date.parse(time);
      if (age > MAX_AGE_MS || age < -60 * 60 * 1000) continue;

      const existing = byKey.get(key);
      if (existing) {
        if (!existing.sources.includes(source.name)) existing.sources.push(source.name);
        continue;
      }
      byKey.set(key, {
        id: hash(key),
        key,
        title,
        summary,
        link: item.link,
        publisher: item.publisher || source.name,
        publisherEn: item.publisher || source.nameEn || source.name,
        sources: [source.name],
        time,
        timeIsExact: Boolean(item.publishedAt),
        firstSeenAt: seenAt,
        place: locate(title, summary),
        ...tags,
      });
    }
  }
  return [...byKey.values()].sort((a, b) => Date.parse(b.time) - Date.parse(a.time)).slice(0, MAX_EVENTS);
}

export async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

export async function writeJsonAtomic(file, value) {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  await writeFile(temp, JSON.stringify(value), 'utf8');
  await rename(temp, file);
}

/**
 * @param {{sourcesFile: string, cacheFile: string, intervalMs: number, log?: (line: string) => void, onUpdate?: (state: object) => void}} options
 *        onUpdate 在每轮抓取完成后调用，不能抛出异常。
 */
export function createAggregator({ sourcesFile, cacheFile, intervalMs, log = () => {}, onUpdate = () => {} }) {
  let state = { updatedAt: null, nextUpdateAt: null, intervalMs, sources: [], events: [] };
  let running = null;
  let timer = null;

  async function refreshOnce() {
    const started = Date.now();
    const { sources } = await readJson(sourcesFile, { sources: [] });
    const previous = new Map(state.sources.map((entry) => [entry.id, entry]));
    const firstSeen = new Map(state.events.map((event) => [event.key, event.firstSeenAt]));

    const results = await Promise.all(
      sources.map(async (source) => {
        const begun = Date.now();
        try {
          const items = await fetchSource(source);
          return { source, items, status: { ok: true, count: items.length, error: null, lastSuccessAt: new Date().toISOString() } };
        } catch (error) {
          const lastSuccessAt = previous.get(source.id)?.lastSuccessAt ?? null;
          return { source, items: null, status: { ok: false, count: 0, error: describeError(error), lastSuccessAt }, ms: Date.now() - begun };
        }
      }),
    );

    // 抓取失败的信息源沿用上一轮的事件，避免一次网络抖动就让地图清空。
    const failedNames = new Set(results.filter((result) => !result.items).map((result) => result.source.name));
    const carried = state.events
      .filter((event) => event.sources.some((name) => failedNames.has(name)))
      .filter((event) => started - Date.parse(event.time) <= MAX_AGE_MS);

    const fresh = buildEvents(results.filter((result) => result.items), started, firstSeen);
    const freshKeys = new Set(fresh.map((event) => event.key));
    const events = [...fresh, ...carried.filter((event) => !freshKeys.has(event.key))]
      .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))
      .slice(0, MAX_EVENTS);

    const anySucceeded = results.some((result) => result.items);
    state = {
      updatedAt: new Date().toISOString(),
      nextUpdateAt: new Date(Date.now() + (anySucceeded ? intervalMs : Math.min(intervalMs, RETRY_MS))).toISOString(),
      intervalMs,
      sources: results.map(({ source, status }) => ({ id: source.id, name: source.name, nameEn: source.nameEn ?? '', ...status })),
      events,
    };
    await writeJsonAtomic(cacheFile, state).catch((error) => log(`缓存写入失败：${describeError(error)}`));
    const okCount = state.sources.filter((entry) => entry.ok).length;
    log(`已更新：${events.length} 条事件，信息源 ${okCount}/${state.sources.length} 可用，用时 ${Date.now() - started}ms`);
    // 没抓到任何新内容时不通知下游，免得用旧报道白白做一次 AI 分析。
    if (anySucceeded) onUpdate(state);
    return state;
  }

  /** 同一时间只跑一轮抓取；并发调用共享同一个结果。 */
  function refresh() {
    running ??= refreshOnce()
      .catch((error) => {
        log(`更新失败：${describeError(error)}`);
        state = { ...state, nextUpdateAt: new Date(Date.now() + Math.min(intervalMs, RETRY_MS)).toISOString() };
        return state;
      })
      .finally(() => {
        running = null;
      });
    return running;
  }

  let stopped = false;

  /** 按 state.nextUpdateAt 安排下一次抓取，抓完再安排下一次。 */
  function schedule() {
    if (stopped) return;
    const wait = Math.max(0, Date.parse(state.nextUpdateAt) - Date.now()) || 0;
    if (wait > 0) log(`下次更新：${new Date(Date.now() + wait).toLocaleString('zh-CN', { hour12: false })}`);
    timer = setTimeout(async () => {
      await refresh();
      schedule();
    }, wait);
    timer.unref?.();
  }

  /** 读回上一轮的缓存，不抓取也不安排定时。 */
  async function load() {
    const cached = await readJson(cacheFile, null);
    if (cached?.events) {
      // 下次更新时间按“上次抓取 + 间隔”重新计算，不沿用缓存里的值：
      // 重启不会额外抓取，也不会打乱固定的更新节奏；改了间隔后立即按新间隔算。
      const allFailed = cached.sources?.length > 0 && cached.sources.every((source) => !source.ok);
      const due = (Date.parse(cached.updatedAt) || 0) + (allFailed ? Math.min(intervalMs, RETRY_MS) : intervalMs);
      state = { ...cached, intervalMs, nextUpdateAt: new Date(Math.max(due, Date.now())).toISOString() };
    }
  }

  return {
    getState: () => state,
    // load() 加 refresh() 是一次性运行（server.js --snapshot）用的：不管到没到预定时间，立刻抓一轮。
    load,
    refresh,
    async start() {
      await load();
      schedule();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
