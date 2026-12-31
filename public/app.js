// 页面入口：定时向服务器取态势快照，按筛选条件刷新地图、列表和侧栏。
import { FACTION_COLORS, OVERLAY_KINDS } from './constants.js';
import { setupDonation } from './donate.js';
import { localTime, relativeTime } from './format.js';
import { applyStatic, getLang, localized, onLangChange, setLang, t } from './i18n.js';
import { createMapView } from './map.js';
import { renderAnalysis, renderCategories, renderFactions, renderFeed, renderLegend, renderOverlayRows, renderSources } from './render.js';

const POLL_MS = 30 * 1000;
const $ = (id) => document.getElementById(id);

const ui = {
  pill: $('status-pill'), statusText: $('status-text'), updatedAt: $('updated-at'), countdown: $('countdown'),
  langButton: $('lang-button'), banner: $('banner'), legend: $('legend'), otherSymbols: $('other-symbols'),
  totalCount: $('total-count'), locatedCount: $('located-count'), windowButtons: [...$('window-control').querySelectorAll('button')], categoryFilters: $('category-filters'),
  overlayFilters: $('overlay-filters'), overlayHint: $('overlay-hint'), factionFilters: $('faction-filters'),
  sources: $('sources'), feed: $('feed'), feedCount: $('feed-count'), feedEmpty: $('feed-empty'), feedEmptyText: $('feed-empty-text'), clearFilters: $('clear-filters'), search: $('search'),
  placeFilter: $('place-filter'), filtersPanel: $('filters-panel'), feedPanel: $('feed-panel'), toggleFilters: $('toggle-filters'), toggleFeed: $('toggle-feed'),
  aiStatus: $('ai-status'), aiSummary: $('ai-summary'), aiMore: $('ai-more'), updateNotice: $('update-notice'),
};

const view = {
  data: null,
  clockOffset: 0,
  hours: 24,
  categories: null,
  factions: new Set(Object.keys(FACTION_COLORS)),
  overlayKinds: new Set(OVERLAY_KINDS),
  query: '',
  place: null,
  selectedId: null,
  knownIds: null,
  newIds: new Set(),
  // 这里存的是出错信息本身而不是成品文字，切换语言后才能重新生成提示。
  apiError: null,
  tilesFailed: false,
};

/** 按服务器时钟校正过的当前时间，避免本机时钟不准导致“几分钟前”算错。 */
const serverNow = () => Date.now() + view.clockOffset;

/** 窄屏上的两个抽屉，同时只开一个；传 null 全部收起。宽屏上这个状态没有作用。 */
function openPanel(name) {
  for (const [id, panel, toggle] of [['filters', ui.filtersPanel, ui.toggleFilters], ['feed', ui.feedPanel, ui.toggleFeed]]) {
    // 收起时焦点若在里面，还给开关它的按钮。
    if (id !== name && panel.classList.contains('is-open') && panel.contains(document.activeElement)) toggle.focus();
    panel.classList.toggle('is-open', id === name);
    toggle.setAttribute('aria-expanded', String(id === name));
  }
}

const mapView = createMapView({
  getNow: serverNow,
  onSelectPlace(place) {
    view.place = place;
    openPanel('feed');
    render();
    ui.placeFilter.focus();
  },
  onTiles(failed) {
    view.tilesFailed = failed;
    renderStatus();
  },
});

const donation = setupDonation({ button: $('donate-button'), dialog: $('donate-dialog') });

function visibleEvents() {
  const now = serverNow();
  const cutoff = now - view.hours * 60 * 60 * 1000;
  const query = view.query.trim().toLowerCase();
  const recent = view.data.events.filter((event) => Date.parse(event.time) >= cutoff);
  const counted = recent.filter((event) => view.categories.has(event.category));
  // 中英文地名都能搜到，与当前界面语言无关。
  const matched = counted.filter((event) => !query || `${event.title} ${event.place?.name ?? ''} ${event.place?.nameEn ?? ''} ${event.publisher}`.toLowerCase().includes(query));
  const listed = view.place ? matched.filter((event) => event.place?.id === view.place.id) : matched;
  return { now, recent, counted, matched, listed };
}

function renderStatus() {
  const { data } = view;
  const now = serverNow();
  const messages = [];
  let state = 'loading';
  let text = t('status.connecting');
  if (view.apiError) {
    state = 'error';
    text = t('status.disconnected');
    messages.push(t('notice.api', { error: view.apiError }));
  } else if (data && !data.updatedAt) {
    text = t('status.firstFetch');
  } else if (data) {
    const ok = data.sources.filter((source) => source.ok).length;
    state = ok === data.sources.length ? 'ok' : ok === 0 ? 'error' : 'partial';
    text = t('status.sources', { ok, total: data.sources.length });
    // 两个半周期：定时任务漏掉一轮、下一轮又晚到一会儿时，不至于误报停更。
    if (now - Date.parse(data.updatedAt) > 2.5 * data.intervalMs) messages.push(t('notice.stale', { time: localTime(data.updatedAt) }));
  }
  if (data?.configErrors?.length) messages.push(t('notice.config', { files: data.configErrors.join(', ') }));
  if (view.tilesFailed) messages.push(t('notice.tiles'));

  ui.pill.dataset.state = state;
  // 窄屏下状态文字会隐藏，只剩圆点，所以同时放进悬停提示。
  ui.pill.title = text;
  ui.statusText.textContent = text;
  ui.updatedAt.textContent = data?.updatedAt
    ? t('status.updated', { time: localTime(data.updatedAt).slice(6), ago: relativeTime(data.updatedAt, now) })
    : t('status.never');
  ui.banner.textContent = messages.join(' ');
  ui.banner.hidden = messages.length === 0;
}

function renderCountdown() {
  const next = view.data?.nextUpdateAt;
  if (!next) {
    ui.countdown.textContent = '';
    return;
  }
  const remaining = Date.parse(next) - serverNow();
  // 更新间隔以小时计，直接显示下次更新的时间，不做倒计时。
  ui.countdown.textContent = remaining > 0 ? t('status.next', { time: localTime(next) }) : t('status.updating');
}

/** 不随数据变化的文字：页面加载和切换语言时各刷新一次。 */
function renderStatic() {
  document.documentElement.lang = getLang() === 'zh' ? 'zh-CN' : 'en';
  document.title = t('app.title');
  applyStatic(document);
  for (const button of ui.windowButtons) button.textContent = t('hours', { n: button.dataset.hours });
  mapView.refreshLabels();
  donation.refresh();
}

function toggleIn(set) {
  return (id) => {
    if (set.has(id)) set.delete(id);
    else set.add(id);
    render();
  };
}

function render() {
  const atTop = ui.feed.parentElement.scrollTop === 0;
  for (const button of ui.windowButtons) button.setAttribute('aria-pressed', String(Number(button.dataset.hours) === view.hours));
  renderStatus();
  renderCountdown();
  // 图例不依赖事件数据，服务器连不上时也要显示。
  renderLegend(ui.legend, ui.otherSymbols, (view.data?.overlays.length ?? 0) > 0);
  if (!view.data) {
    ui.feedEmpty.hidden = false;
    ui.feedEmptyText.textContent = t(view.apiError ? 'feed.offline' : 'status.connecting');
    return;
  }
  const { sources, categories, units, overlays } = view.data;
  const { now, recent, counted, matched, listed } = visibleEvents();
  // 首次抓取完成之前还不知道有几条，写横线而不是 0。
  const fetched = Boolean(view.data.updatedAt);
  const figure = (n) => (fetched ? n : '—');

  renderCategories(ui.categoryFilters, categories, (id) => figure(recent.filter((event) => event.category === id).length), view.categories, toggleIn(view.categories));
  ui.totalCount.textContent = figure(counted.length);
  ui.locatedCount.textContent = figure(counted.filter((event) => event.place).length);
  // 没有标绘时不显示开关，只说明这一层为什么是空的。
  renderOverlayRows(
    ui.overlayFilters,
    overlays.length === 0 ? [] : OVERLAY_KINDS.map((id) => ({ id, count: overlays.filter((overlay) => overlay.kind === id).length })),
    view.overlayKinds,
    toggleIn(view.overlayKinds),
  );
  ui.overlayHint.textContent = t(overlays.length === 0 ? 'hint.noOverlays' : 'hint.overlays');
  renderAnalysis(ui.aiStatus, ui.aiSummary, view.data.analysis, now);
  renderSummaryToggle();
  renderFactions(ui.factionFilters, units, view.factions, toggleIn(view.factions));
  renderSources(ui.sources, sources, now, fetched);
  mapView.renderOverlays(overlays, view.overlayKinds);
  mapView.renderEvents(matched, now);
  mapView.renderUnits(units, view.factions);
  renderFeed(ui.feed, listed, { selectedId: view.selectedId, newIds: view.newIds, now, atTop, onSelect: selectEvent });

  ui.feedCount.textContent = figure(listed.length);
  ui.feedEmpty.hidden = listed.length > 0;
  ui.feedEmptyText.textContent = t(fetched ? 'feed.empty' : 'feed.loading');
  ui.clearFilters.hidden = view.data.events.length === 0;
  ui.placeFilter.hidden = !view.place;
  ui.placeFilter.textContent = view.place ? t('feed.only', { name: localized(view.place.name, view.place.nameEn) }) : '';
}

/** 概述默认只露出前几行，免得把事件挤到下面；放得下时不显示按钮。 */
function renderSummaryToggle() {
  const open = ui.aiSummary.classList.contains('is-open');
  ui.aiMore.hidden = !open && ui.aiSummary.scrollHeight <= ui.aiSummary.clientHeight + 1;
  ui.aiMore.setAttribute('aria-expanded', String(open));
  ui.aiMore.textContent = t(open ? 'action.less' : 'action.more');
  // 有概述时，更新时间等说明跟着全文一起展开；没有概述时这一句就是全部内容。最近一次失败了，就一直露着。
  ui.aiStatus.hidden = !ui.aiMore.hidden && !open && view.data.analysis.status !== 'error';
}

function selectEvent(event) {
  view.selectedId = event.id;
  for (const item of ui.feed.children) item.classList.toggle('is-selected', item.dataset.id === event.id);
  if (event.place && mapView.focus(event.place.id)) openPanel(null);
}

/** @param {number} serverDate 响应头里的服务器时间；取不到时是 NaN，改用访客自己的时钟。 */
function applyData(data, serverDate) {
  // 首次加载不算“新事件”，之后才标出新出现的条目，一直标到下一次更新。
  if (data.updatedAt !== view.data?.updatedAt) {
    const ids = new Set(data.events.map((event) => event.id));
    view.newIds = view.knownIds ? new Set([...ids].filter((id) => !view.knownIds.has(id))) : new Set();
    view.knownIds = ids;
  }
  view.categories ??= new Set(data.categories);
  view.clockOffset = serverDate - Date.now() || 0;
  // 快照里的过期标志是生成时算的。定时任务停了以后要靠页面自己判断，旧的 AI 战线才不会一直留在地图上。
  if (data.analysis.lastRunAt && serverNow() - Date.parse(data.analysis.lastRunAt) > 2.5 * data.intervalMs) {
    data.analysis.expired = true;
    data.overlays = data.overlays.filter((overlay) => overlay.origin !== 'ai');
  }
  view.data = data;
  donation.update(data.donation);
  // 页面开着不动时不会加载新代码：服务器上的前端文件变了，就提示重新加载。
  view.build ??= data.build;
  ui.updateNotice.hidden = data.build === view.build;
}

/** 向服务器取最新的态势快照。服务器按固定间隔自己更新，页面只负责读取。 */
async function load() {
  try {
    const response = await fetch('/state.json', { cache: 'no-store' });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
    applyData(body, Date.parse(response.headers.get('date')));
    view.apiError = null;
  } catch (error) {
    view.apiError = error.message;
  }
  render();
}

ui.updateNotice.addEventListener('click', () => location.reload());
$('fit-units').addEventListener('click', () => {
  openPanel(null);
  mapView.showAllUnits();
});
$('reset-view').addEventListener('click', mapView.resetView);
ui.langButton.addEventListener('click', () => setLang(getLang() === 'zh' ? 'en' : 'zh'));
onLangChange(() => {
  renderStatic();
  render();
});

for (const button of ui.windowButtons) {
  button.addEventListener('click', () => {
    view.hours = Number(button.dataset.hours);
    render();
  });
}

// 停手片刻再筛选：每筛一次都要重排地名，逐字做会卡。
let typing = 0;
ui.search.addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(() => {
    view.query = ui.search.value;
    render();
  }, 150);
});

ui.aiMore.addEventListener('click', () => {
  ui.aiSummary.classList.toggle('is-open');
  renderSummaryToggle();
});

ui.placeFilter.addEventListener('click', () => {
  view.place = null;
  render();
  // 按钮自己消失了，把键盘焦点交给列表。
  ui.feed.focus({ preventScroll: true });
});
ui.clearFilters.addEventListener('click', () => {
  view.query = '';
  ui.search.value = '';
  view.place = null;
  view.categories = new Set(view.data.categories);
  // 这个时段本来就没有事件时，时段也放到最宽。
  if (visibleEvents().recent.length === 0) view.hours = 72;
  render();
  ui.feed.focus({ preventScroll: true });
});

// 图下那句短说明，点开就是侧栏里的全文。
$('open-notes').addEventListener('click', () => {
  const notes = $('notes');
  openPanel('filters');
  notes.open = true;
  ui.filtersPanel.scrollTop += notes.getBoundingClientRect().top - ui.filtersPanel.getBoundingClientRect().top;
  notes.querySelector('summary').focus({ preventScroll: true });
});

ui.toggleFeed.addEventListener('click', () => {
  const opening = !ui.feedPanel.classList.contains('is-open');
  openPanel(opening ? 'feed' : null);
  // 列表在网页里排在地图后面，焦点直接过去，键盘不用先走完一百多个标记。
  if (opening) ui.feed.focus({ preventScroll: true });
});
ui.toggleFilters.addEventListener('click', () => openPanel(ui.filtersPanel.classList.contains('is-open') ? null : 'filters'));
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  openPanel(null);
  // 焦点在标签或标记上时，Leaflet 自己收不到这个键。
  mapView.closePopup();
});
// 点到或键盘走到筛选抽屉外面就收起，不然焦点会落在抽屉底下看不见的按钮上；标题栏里的按钮自己会处理。
for (const type of ['pointerdown', 'focusin']) {
  document.addEventListener(type, (event) => {
    if (ui.filtersPanel.classList.contains('is-open') && !event.target.closest('.legend-panel, .title-block')) openPanel(null);
  });
}

// 手机上图例默认收成一个按钮，其他宽度一直展开。
const compact = matchMedia('(max-width: 760px), (max-height: 560px)');
const fitLegend = () => { $('legend-box').open = !compact.matches; };
compact.addEventListener('change', fitLegend);
fitLegend();

// 手机上左上角一行放不下四组按钮，“全部基地”收进筛选抽屉。
const phone = matchMedia('(max-width: 760px)');
const placeFit = () => (phone.matches ? ui.factionFilters.after($('fit-units')) : $('reset-view').before($('fit-units')));
phone.addEventListener('change', placeFit);
placeFit();

renderStatic();
render();
load();
setInterval(load, POLL_MS);
