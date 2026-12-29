// 页面入口：定时向服务器取态势快照，按筛选条件刷新地图、列表和侧栏。
import { FACTION_COLORS, OVERLAY_KINDS } from './constants.js';
import { setupDonation } from './donate.js';
import { localTime, relativeTime } from './format.js';
import { applyStatic, getLang, localized, onLangChange, setLang, t } from './i18n.js';
import { createMapView } from './map.js';
import { renderAnalysis, renderChips, renderFeed, renderLegend, renderSources, renderStats } from './render.js';

const POLL_MS = 30 * 1000;
const $ = (id) => document.getElementById(id);

const ui = {
  pill: $('status-pill'), statusText: $('status-text'), updatedAt: $('updated-at'), countdown: $('countdown'),
  langButton: $('lang-button'), banner: $('banner'), legend: $('legend'),
  stats: $('stats'), windowControl: $('window-control'), categoryFilters: $('category-filters'),
  overlayFilters: $('overlay-filters'), overlayHint: $('overlay-hint'), factionFilters: $('faction-filters'),
  sources: $('sources'), feed: $('feed'), feedCount: $('feed-count'), feedEmpty: $('feed-empty'), search: $('search'),
  placeFilter: $('place-filter'), filtersPanel: $('filters-panel'), feedPanel: $('feed-panel'),
  aiStatus: $('ai-status'), aiSummary: $('ai-summary'), updateNotice: $('update-notice'),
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

const mapView = createMapView({
  getNow: serverNow,
  onSelectPlace(place) {
    view.place = place;
    ui.feedPanel.classList.add('is-open');
    ui.filtersPanel.classList.remove('is-open');
    render();
  },
  onTileError() {
    view.tilesFailed = true;
    renderStatus();
  },
});

const donation = setupDonation({ button: $('donate-button'), dialog: $('donate-dialog') });

function visibleEvents() {
  const now = serverNow();
  const cutoff = now - view.hours * 60 * 60 * 1000;
  const query = view.query.trim().toLowerCase();
  const inWindow = view.data.events.filter((event) => Date.parse(event.time) >= cutoff);
  const matched = inWindow.filter((event) => {
    if (!view.categories.has(event.category)) return false;
    if (!query) return true;
    // 中英文地名都能搜到，与当前界面语言无关。
    return `${event.title} ${event.place?.name ?? ''} ${event.place?.nameEn ?? ''} ${event.publisher}`.toLowerCase().includes(query);
  });
  const listed = view.place ? matched.filter((event) => event.place?.id === view.place.id) : matched;
  return { now, inWindow, matched, listed };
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
  for (const button of ui.windowControl.children) button.textContent = t('hours', { n: button.dataset.hours });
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
  renderStatus();
  renderCountdown();
  // 图例不依赖事件数据，服务器连不上时也要显示。
  renderLegend(ui.legend, (view.data?.overlays.length ?? 0) > 0);
  if (!view.data) return;
  const { sources, categories, units, overlays } = view.data;
  const { now, inWindow, matched, listed } = visibleEvents();
  const combat = inWindow.filter((event) => event.category === 'combat').length;

  renderStats(ui.stats, [
    { label: t('stat.events', { n: view.hours }), value: inWindow.length },
    { label: t('stat.combat'), value: combat, tone: combat > 0 ? 'high' : null },
    { label: t('stat.located'), value: inWindow.filter((event) => event.place).length },
    { label: t('stat.sources'), value: `${sources.filter((source) => source.ok).length}/${sources.length}` },
  ]);
  renderChips(
    ui.categoryFilters,
    categories.map((id) => ({ id, label: t(`cat.${id}`), count: inWindow.filter((event) => event.category === id).length })),
    view.categories,
    toggleIn(view.categories),
  );
  // 没有标绘时不显示开关，只说明这一层为什么是空的。
  renderChips(
    ui.overlayFilters,
    overlays.length === 0 ? [] : OVERLAY_KINDS.map((id) => ({ id, label: t(`overlay.${id}`), count: overlays.filter((overlay) => overlay.kind === id).length })),
    view.overlayKinds,
    toggleIn(view.overlayKinds),
  );
  ui.overlayHint.textContent = t(overlays.length === 0 ? 'hint.noOverlays' : 'hint.overlays');
  renderAnalysis(ui.aiStatus, ui.aiSummary, view.data.analysis, now);
  renderChips(
    ui.factionFilters,
    Object.entries(FACTION_COLORS).map(([id, color]) => ({ id, label: t(`faction.${id}`), color, count: units.filter((unit) => unit.faction === id).length })),
    view.factions,
    toggleIn(view.factions),
  );
  renderSources(ui.sources, sources, now);
  mapView.renderOverlays(overlays, view.overlayKinds);
  mapView.renderEvents(matched, now);
  mapView.renderUnits(units, view.factions);
  renderFeed(ui.feed, listed, { selectedId: view.selectedId, newIds: view.newIds, now, onSelect: selectEvent });

  ui.feedCount.textContent = String(listed.length);
  ui.feedEmpty.hidden = listed.length > 0;
  ui.feedEmpty.textContent = t(view.data.updatedAt ? 'feed.empty' : 'feed.loading');
  ui.placeFilter.hidden = !view.place;
  ui.placeFilter.textContent = view.place ? t('feed.only', { name: localized(view.place.name, view.place.nameEn) }) : '';
}

function selectEvent(event) {
  view.selectedId = event.id;
  for (const item of ui.feed.children) item.classList.toggle('is-selected', item.dataset.id === event.id);
  if (event.place && mapView.focus(event.place.id)) ui.feedPanel.classList.remove('is-open');
}

/** @param {number} serverDate 响应头里的服务器时间；取不到时是 NaN，改用访客自己的时钟。 */
function applyData(data, serverDate) {
  const ids = new Set(data.events.map((event) => event.id));
  // 首次加载不算“新事件”，之后才高亮新出现的条目。
  view.newIds = view.knownIds ? new Set([...ids].filter((id) => !view.knownIds.has(id))) : new Set();
  view.knownIds = ids;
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
  view.newIds = new Set();
}

ui.updateNotice.addEventListener('click', () => location.reload());
$('fit-units').addEventListener('click', () => {
  mapView.showAllUnits();
  ui.filtersPanel.classList.remove('is-open');
});
$('reset-view').addEventListener('click', () => {
  mapView.resetView();
  ui.filtersPanel.classList.remove('is-open');
});
ui.langButton.addEventListener('click', () => setLang(getLang() === 'zh' ? 'en' : 'zh'));
onLangChange(() => {
  renderStatic();
  render();
});

ui.windowControl.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-hours]');
  if (!button) return;
  view.hours = Number(button.dataset.hours);
  for (const other of ui.windowControl.children) other.classList.toggle('is-active', other === button);
  render();
});

ui.search.addEventListener('input', () => {
  view.query = ui.search.value;
  render();
});

ui.placeFilter.addEventListener('click', () => {
  view.place = null;
  render();
});

$('toggle-feed').addEventListener('click', () => {
  ui.filtersPanel.classList.remove('is-open');
  ui.feedPanel.classList.toggle('is-open');
});
$('toggle-filters').addEventListener('click', () => {
  ui.feedPanel.classList.remove('is-open');
  ui.filtersPanel.classList.toggle('is-open');
});

renderStatic();
render();
load();
setInterval(load, POLL_MS);
