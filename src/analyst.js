// AI 态势分析的调度与调用：新闻每更新一次，就把近期报道发给 Claude API 分析一次，结果缓存到磁盘。
// 每一份新闻快照只分析一次，所以战线的更新频率与新闻完全一致，重启服务器也不会重复调用。
// 没有 API 密钥时整个功能关闭，不发任何请求，也不产生费用。
import { readJson, writeJsonAtomic } from './aggregator.js';
import { buildRequest, validateAnalysis } from './analysis.js';

const API_VERSION = '2026-10-21';
const REQUEST_TIMEOUT_MS = 180 * 1000;
const HOUR = 60 * 60 * 1000;

class AnalysisError extends Error {
  /** @param {boolean} billed 这次失败是否可能已经计费 */
  constructor(message, billed) {
    super(message);
    this.billed = billed;
  }
}

async function callClaude({ baseUrl, apiKey, body, fetchImpl }) {
  let response;
  try {
    response = await fetchImpl(new URL('/v1/messages', baseUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}`, 'anthropic-version': API_VERSION },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    // 超时的请求可能已经在生成，按已计费处理。
    if (error?.name === 'TimeoutError') throw new AnalysisError('请求超时', true);
    // 不用 error.message：密钥里夹了换行时，它会把整个请求头连同密钥一起带进日志。
    throw new AnalysisError(`请求未能发出：${error?.cause?.code ?? error?.name}`, false);
  }
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    // 下面按状态码处理。
  }
  if (!response.ok) throw new AnalysisError(`HTTP ${response.status}：${data?.error?.message ?? text.slice(0, 200)}`, false);
  // 只有正常结束的回答才保证符合 JSON 结构；被截断或被拒绝的不解析。
  if (data?.stop_reason !== 'end_turn') throw new AnalysisError(`回答未正常结束（stop_reason=${data?.stop_reason}）`, true);
  const output = data.content?.find((block) => block.type === 'text')?.text;
  try {
    return { result: JSON.parse(output), usage: data.usage ?? {} };
  } catch {
    throw new AnalysisError('回答不是有效的 JSON', true);
  }
}

const iso = (ms) => new Date(ms).toISOString();

/**
 * @param {{apiKey?: string, model: string, intervalMs: number, cacheFile: string, baseUrl?: string,
 *          log?: (line: string) => void, fetchImpl?: typeof fetch, now?: () => number}} options
 *        intervalMs 是新闻的更新间隔，用来判断分析结果是否过期。
 */
export function createAnalyst({ apiKey, model, intervalMs, cacheFile, baseUrl = 'https://api.anthropic.com', log = () => {}, fetchImpl = fetch, now = Date.now }) {
  const enabled = Boolean(apiKey);
  // 请求没有到达模型（网络不通、密钥无效等）时不计费，过这么久用同一份新闻重试。
  const retryMs = Math.min(intervalMs, HOUR);
  // 保险：无论什么原因，两次调用之间至少隔这么久，防止异常情况下连续计费。
  const minGapMs = Math.min(intervalMs / 2, HOUR / 2);
  let state = { newsAt: null, lastAttemptAt: null, retryAt: null, lastRunAt: null, status: null, model: null, summary: '', summaryEn: '', overlays: [], usage: null };
  let running = false;

  const save = () => writeJsonAtomic(cacheFile, state).catch((error) => log(`AI 分析缓存写入失败：${error.message}`));

  /**
   * 这份新闻快照还没分析过就调用 API，否则什么都不做。新闻更新后调用一次，之后定时再问一遍以便重试。
   * @param {object[]} events 新闻快照里的事件
   * @param {string | null} newsAt 新闻快照的更新时间，用来识别“是不是同一份新闻”
   * @returns {Promise<boolean>} 这次是否调用了 API
   */
  async function maybeRun(events, newsAt) {
    if (!enabled || running || !newsAt || events.length === 0 || newsAt === state.newsAt) return false;
    const started = now();
    if (state.retryAt && started < Date.parse(state.retryAt)) return false;
    if (state.lastAttemptAt && started - Date.parse(state.lastAttemptAt) < minGapMs) return false;

    running = true;
    const previousNewsAt = state.newsAt;
    // 发请求之前先把“这份新闻已处理”写入磁盘：即使进程中途崩溃重启，也不会对同一份新闻重复调用。
    state = { ...state, newsAt, lastAttemptAt: iso(started), retryAt: null };
    await save();
    try {
      const { sent, body } = buildRequest({ events, model, now: started });
      const { result, usage } = await callClaude({ baseUrl, apiKey, body, fetchImpl });
      const checked = validateAnalysis(result, sent);
      const tokens = { input: usage.input_tokens ?? null, output: usage.output_tokens ?? null };
      state = { ...state, lastRunAt: iso(started), status: 'ok', model, summary: checked.summary, summaryEn: checked.summaryEn, overlays: checked.overlays, usage: tokens };
      log(`AI 态势分析完成：发送 ${sent.length} 条报道，采纳 ${checked.overlays.length} 条标绘，丢弃 ${checked.dropped} 条；用量 输入 ${tokens.input} / 输出 ${tokens.output} tokens`);
    } catch (error) {
      if (error.billed === false) {
        state = { ...state, status: 'error', newsAt: previousNewsAt, retryAt: iso(started + retryMs) };
        log(`AI 态势分析失败：${error.message}；未计费，将在 ${state.retryAt} 之后重试`);
      } else {
        state = { ...state, status: 'error' };
        log(`AI 态势分析失败：${error.message}；这次调用可能已计费，不再重试，等下一次新闻更新`);
      }
    } finally {
      await save();
      running = false;
    }
    return true;
  }

  return {
    enabled,
    maybeRun,
    async start() {
      const cached = await readJson(cacheFile, null);
      if (Array.isArray(cached?.overlays)) state = { ...state, ...cached };
      log(enabled ? `AI 态势分析已启用：模型 ${model}，随每次新闻更新运行` : 'AI 态势分析未启用（ANTHROPIC_API_KEY 未设置或为空），不会调用任何付费接口');
    },
    /**
     * 给页面看的内容：不含用量和出错详情。超过两个更新周期没有成功分析时，不再显示旧标绘。
     * @param {string | null} [newsNextAt] 新闻的下次更新时间，也就是下次分析的时间
     */
    publicView(newsNextAt = null) {
      const expired = Boolean(state.lastRunAt) && now() - Date.parse(state.lastRunAt) > 2 * intervalMs;
      const show = enabled && !expired;
      return {
        enabled,
        status: state.status,
        lastRunAt: state.lastRunAt,
        nextRunAt: enabled ? (state.retryAt ?? newsNextAt) : null,
        model: state.model,
        expired,
        summary: show ? state.summary : '',
        summaryEn: show ? state.summaryEn : '',
        overlays: show ? state.overlays : [],
      };
    },
  };
}
