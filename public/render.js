// 侧栏与事件列表的渲染函数。全部通过 el() 创建节点，新闻标题等外部文本只进 textContent。
import { FACTION_COLORS, NEUTRAL_COLOR, SEVERITY_COLORS } from './constants.js';
import { el, localTime, relativeTime } from './format.js';
import { localized, t } from './i18n.js';

export function renderStats(container, stats) {
  container.replaceChildren(
    ...stats.map(({ label, value, tone }) =>
      el('div', { class: 'stat', 'data-tone': tone }, [el('b', { text: value }), el('span', { text: label })]),
    ),
  );
}

/**
 * @param {{id: string, label: string, count?: number, color?: string}[]} entries
 * @param {Set<string>} enabled
 */
export function renderChips(container, entries, enabled, onToggle) {
  container.replaceChildren(
    ...entries.map(({ id, label, count, color }) => {
      const chip = el('button', { class: 'chip', type: 'button', 'aria-pressed': String(enabled.has(id)) }, [
        el('i'),
        label,
        count === undefined ? null : el('em', { text: count }),
      ]);
      if (color) chip.style.setProperty('--chip', color);
      chip.addEventListener('click', () => onToggle(id));
      return chip;
    }),
  );
}

export function renderSources(container, sources, now) {
  container.replaceChildren(
    ...sources.map((source) => {
      let meta = t('src.count', { n: source.count });
      if (!source.ok) {
        meta = source.lastSuccessAt ? t('src.failedSince', { ago: relativeTime(source.lastSuccessAt, now) }) : t('src.failed');
      }
      return el('li', { dataset: { ok: String(source.ok) }, title: source.ok ? null : t('src.reason', { error: source.error }) }, [
        el('span', { class: 'dot' }),
        el('span', { class: 'name', text: localized(source.name, source.nameEn) }),
        el('span', { class: 'meta', text: meta }),
      ]);
    }),
  );
}

/** AI 态势分析的状态和文字概述。 */
export function renderAnalysis(statusNode, summaryNode, analysis, now) {
  let status = t('ai.disabled');
  if (analysis.enabled) {
    if (analysis.expired) status = t('ai.expired');
    else if (analysis.status === 'error') status = t('ai.failed');
    else if (!analysis.lastRunAt) status = t('ai.pending');
    else status = t('ai.updated', { ago: relativeTime(analysis.lastRunAt, now), next: analysis.nextRunAt ? localTime(analysis.nextRunAt) : '—' });
  }
  statusNode.textContent = status;
  const summary = analysis.expired ? '' : localized(analysis.summary, analysis.summaryEn);
  summaryNode.textContent = summary;
  summaryNode.hidden = !summary;
}

/** @param {boolean} showOverlays 有态势标绘时才显示战线等图例。 */
export function renderLegend(container, showOverlays) {
  const swatch = (color, label, shape = '') => {
    const mark = el('i', { class: shape || null });
    mark.style.setProperty('--c', color);
    return el('span', {}, [mark, label]);
  };
  const overlayItems = showOverlays
    ? [
        swatch(NEUTRAL_COLOR, t('overlay.front'), 'ln'),
        swatch(NEUTRAL_COLOR, t('overlay.advance'), 'ln dashed'),
        swatch(NEUTRAL_COLOR, t('overlay.zone'), 'sq dashed'),
      ]
    : [];
  container.replaceChildren(
    swatch(SEVERITY_COLORS[3], t('legend.combat')),
    swatch(SEVERITY_COLORS[2], t('legend.activity')),
    swatch(SEVERITY_COLORS[1], t('legend.background')),
    ...Object.entries(FACTION_COLORS).map(([id, color]) => swatch(color, t('legend.base', { faction: t(`faction.${id}`) }), 'sq')),
    ...overlayItems,
  );
}

/**
 * @param {object[]} events 已筛选、已排序的事件
 * @param {{selectedId: string | null, newIds: Set<string>, now: number, onSelect: (event: object) => void}} options
 */
export function renderFeed(container, events, { selectedId, newIds, now, onSelect }) {
  container.replaceChildren(
    ...events.map((event) => {
      const metrics = [];
      if (event.metrics.aircraft !== null) metrics.push(t('feed.aircraft', { n: event.metrics.aircraft }));
      if (event.metrics.vessels !== null) metrics.push(t('feed.vessels', { n: event.metrics.vessels }));
      const ago = relativeTime(event.time, now);

      const classes = ['item', event.id === selectedId && 'is-selected', newIds.has(event.id) && 'is-new'].filter(Boolean).join(' ');
      const item = el('li', { class: classes, dataset: { sev: event.severity, id: event.id } }, [
        el('div', { class: 'item-top' }, [
          el('span', { class: 'tag', text: t(`cat.${event.category}`) }),
          event.place ? el('span', { class: 'item-place', text: `◎ ${localized(event.place.name, event.place.nameEn)}` }) : null,
          el('time', {
            datetime: event.time,
            title: localTime(event.time),
            // 信息源没给发布时间时，用的是本程序首次抓到它的时间。
            text: event.timeIsExact ? ago : t('feed.foundAt', { ago }),
          }),
        ]),
        // 标题和摘要保留原文，不翻译。
        el('a', { class: 'item-title', href: event.link, text: event.title }),
        event.summary ? el('p', { class: 'item-summary', text: event.summary }) : null,
        el('div', { class: 'item-meta' }, [
          el('span', { text: localized(event.publisher, event.publisherEn) }),
          event.sources.length > 1 ? el('span', { text: t('feed.inSources', { n: event.sources.length }) }) : null,
          metrics.length > 0 ? el('span', {}, [t('feed.mentions'), el('b', { text: metrics.join(' · ') })]) : null,
        ]),
      ]);
      item.addEventListener('click', (clickEvent) => {
        if (!clickEvent.target.closest('a')) onSelect(event);
      });
      return item;
    }),
  );
}
