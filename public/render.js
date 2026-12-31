// 侧栏与事件列表的渲染函数。全部通过 el() 创建节点，新闻标题等外部文本只进 textContent。
import { CATEGORY_SEVERITY, FACTION_COLORS, OVERLAY_KINDS, UNIT_TYPES } from './constants.js';
import { el, localTime, relativeTime } from './format.js';
import { getLang, localized, t } from './i18n.js';
import { eventMark, sampleMark, unitMark } from './symbols.js';

/** 所属方的色块。 */
function sideMark(color) {
  const mark = el('i', { class: 'side-mark' });
  mark.style.setProperty('--side', color);
  return mark;
}

/** 重建子节点后把键盘焦点还给同一个控件，否则每次开关或轮询都会丢焦点。 */
function rebuild(container, nodes) {
  const key = container.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  container.replaceChildren(...nodes);
  if (key) container.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

/** 行头开关：符号（可省略）加名称，按下表示显示。 */
function rowToggle(id, mark, label, enabled, onToggle) {
  const button = el('button', { class: 'row-toggle', type: 'button', 'aria-pressed': String(enabled.has(id)), dataset: { key: id } }, [mark, el('span', { text: label })]);
  button.addEventListener('click', () => onToggle(id));
  return button;
}

/** 类别列表：符号、名称、当前时段的条数，同时就是图例。@param {(id: string) => number | string} countOf */
export function renderCategories(container, categories, countOf, enabled, onToggle) {
  // 从重到轻：交火、军事活动、部署与背景，与地图上的三种形状对应。
  const level = (id) => CATEGORY_SEVERITY[id] ?? 2;
  const sorted = [...categories].sort((a, b) => level(b) - level(a));
  rebuild(container, sorted.map((id) => {
    const button = rowToggle(id, eventMark(level(id)), t(`cat.${id}`), enabled, onToggle);
    button.append(el('b', { text: countOf(id) }));
    button.dataset.empty = String(countOf(id) === 0);
    return button;
  }));
}

/** 各方的基地：色块与地图上的标记、陆地色带一致。 */
export function renderFactions(container, units, enabled, onToggle) {
  rebuild(container, Object.entries(FACTION_COLORS).map(([id, color]) => {
    const button = rowToggle(id, sideMark(color), t(`faction.${id}`), enabled, onToggle);
    button.append(el('b', { text: units.filter((unit) => unit.faction === id).length }));
    return button;
  }));
}

export function renderOverlayRows(container, entries, enabled, onToggle) {
  rebuild(container, entries.map(({ id, count }) => {
    const button = rowToggle(id, sampleMark(id), t(`overlay.${id}`), enabled, onToggle);
    button.append(el('b', { text: count }));
    return button;
  }));
}

/** 失败原因是服务器写的中文，英文界面翻译常见的两种，其余的不显示。 */
const reasonOf = (error) => (error === '请求超时' ? t('src.timeout') : error === '没有解析出任何条目' ? t('src.empty') : getLang() === 'en' && /[一-龥]/.test(error) ? null : error);

export function renderSources(container, sources, now, fetched) {
  container.replaceChildren(
    ...sources.map((source) => {
      const reason = !source.ok && source.error && reasonOf(source.error);
      let meta = t('src.count', { n: source.count });
      // 还没抓过的源既不算正常也不算失败。
      if (!fetched) meta = '—';
      else if (!source.ok) {
        meta = source.lastSuccessAt ? t('src.failedSince', { ago: relativeTime(source.lastSuccessAt, now) }) : t('src.failed');
      }
      return el('li', { dataset: { ok: String(source.ok || !fetched) }, title: reason ? t('src.reason', { error: reason }) : null }, [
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

/**
 * 侧栏里的图例只补类别和各方列表没说到的符号；窄屏上侧栏收在抽屉里，地图旁另放一份全的。
 * @param {boolean} showOverlays 有态势标绘时才显示战线等图例
 */
export function renderLegend(container, others, showOverlays) {
  const entry = (mark, label) => el('span', {}, [mark, label]);
  const common = () => [
    ...UNIT_TYPES.map((type) => entry(unitMark(type), t(`glyph.${type}`))),
    entry(sampleMark('median'), t('legend.median')),
    entry(sampleMark('fresh'), t('legend.fresh')),
    entry(sampleMark('area'), t('legend.area')),
  ];
  others.replaceChildren(...common());
  container.replaceChildren(
    entry(eventMark(3), t('legend.combat')),
    entry(eventMark(2), t('legend.activity')),
    entry(eventMark(1), t('legend.background')),
    ...(showOverlays ? [...OVERLAY_KINDS.map((kind) => entry(sampleMark(kind), t(`overlay.${kind}`))), el('p', { text: t('legend.confidence') })] : []),
    ...common(),
    ...Object.entries(FACTION_COLORS).map(([id, color]) => entry(sideMark(color), t(`faction.${id}`))),
  );
}

function feedItem(event, { selectedId, newIds, now, onSelect }) {
  const metrics = [];
  if (event.metrics.aircraft !== null) metrics.push(t('feed.aircraft', { n: event.metrics.aircraft }));
  if (event.metrics.vessels !== null) metrics.push(t('feed.vessels', { n: event.metrics.vessels }));
  const ago = relativeTime(event.time, now);
  const { place } = event;

  const item = el('li', { class: event.id === selectedId ? 'item is-selected' : 'item', dataset: { sev: event.severity, id: event.id } }, [
    eventMark(event.severity),
    el('div', { class: 'item-top' }, [
      el('span', { class: 'item-category', text: t(`cat.${event.category}`) }),
      // 地点是按钮：键盘也能把地图移过去。
      place ? el('button', { class: 'item-place', type: 'button', dataset: { key: `place-${event.id}` }, text: localized(place.name, place.nameEn) }) : null,
      newIds.has(event.id) ? el('b', { class: 'item-new', text: t('feed.new') }) : null,
      el('time', {
        datetime: event.time,
        title: localTime(event.time),
        // 信息源没给发布时间时，用的是本程序首次抓到它的时间。
        text: event.timeIsExact ? ago : t('feed.foundAt', { ago }),
      }),
    ]),
    // 标题和摘要保留原文，不翻译。
    el('a', { class: 'item-title', href: event.link, dataset: { key: `link-${event.id}` }, text: event.title }),
    event.summary ? el('p', { class: 'item-summary', text: event.summary }) : null,
    metrics.length > 0 ? el('p', { class: 'item-metrics' }, [t('feed.mentions'), el('b', { text: metrics.join(t('list.comma')) })]) : null,
    el('p', { class: 'item-meta' }, [
      el('span', { text: localized(event.publisher, event.publisherEn) }),
      event.sources.length > 1 ? el('span', { text: t('feed.inSources', { n: event.sources.length }) }) : null,
    ]),
  ]);
  item.addEventListener('click', (clickEvent) => {
    if (!clickEvent.target.closest('a')) onSelect(event);
  });
  return item;
}

/**
 * @param {object[]} events 已筛选、已排序的事件
 * @param {{selectedId: string | null, newIds: Set<string>, now: number, atTop: boolean, onSelect: (event: object) => void}} options
 */
export function renderFeed(container, events, options) {
  let day = '';
  const nodes = [];
  for (const event of events) {
    // 跨日时插一行日期，相对时间之外多一个参照。
    const date = localTime(event.time).slice(0, 5);
    if (date !== day) nodes.push(el('li', { class: 'day' }, [el('time', { datetime: event.time.slice(0, 10), text: date })]));
    day = date;
    nodes.push(feedItem(event, options));
  }
  // 停在开头时，看不见的条目先不排版，手机上打开更快。滚到中间时全部排好，并把眼前第一条放回原处。
  const box = container.parentElement;
  const place = (node) => node.getBoundingClientRect();
  const seen = options.atTop ? null : [...container.children].find((node) => node.dataset.id && place(node).bottom > place(box).top);
  const was = seen && place(seen).top;
  container.classList.toggle('is-lazy', options.atTop);
  rebuild(container, nodes);
  const same = seen && nodes.find((node) => node.dataset.id === seen.dataset.id);
  if (same) box.scrollTop += place(same).top - was;
}
