// 地图视图：底图、参考线、事件标记和单位标记。Leaflet 由 index.html 以全局变量 L 引入。
import { setupBasemaps } from './basemap.js';
import { FACTION_COLORS, SEVERITY_COLORS } from './constants.js';
import { el, relativeTime } from './format.js';
import { getLang, localized, t } from './i18n.js';
import { createOverlayLayer } from './overlays.js';
import { setupTerritories } from './territories.js';

const L = window.L;
const FRESH_MS = 60 * 60 * 1000;
// 默认视野：台湾海峡。
const HOME = { center: [24.2, 120.6], zoom: 7 };
const placeName = (place) => localized(place.name, place.nameEn);

/** 单位标记：颜色直接取自所属方，新增阵营时不用再写 CSS。 */
function unitGlyph(unit) {
  const node = el('div', { class: 'unit-marker', dataset: { faction: unit.faction }, text: t(`glyph.${unit.type}`) });
  node.style.setProperty('--side', FACTION_COLORS[unit.faction]);
  return node;
}

/**
 * @param {{onSelectPlace: (place: object) => void, onTileError: () => void, getNow: () => number}} handlers
 *        getNow 返回按服务器时钟校正过的当前时间。
 */
export function createMapView({ onSelectPlace, onTileError, getNow }) {
  const map = L.map('map', { ...HOME, minZoom: 3, maxZoom: 11, zoomControl: false });
  L.control.zoom({ position: 'topright' }).addTo(map);
  // 只保留文字署名，去掉 Leaflet 默认前缀里的图标。
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener noreferrer">Leaflet</a>');

  // 底图（重新上色的深色底图或卫星影像）和左上角的切换按钮。
  const basemaps = setupBasemaps(map, { onTileError });
  // 陆地按阵营着色，始终显示。
  setupTerritories(map);

  // 左上角的按钮和 Leaflet 自带的控件都盖在弹窗之上，弹窗没法用样式抬到它们上面。
  // 弹窗打开时 Leaflet 会平移地图让它完整露出；把顶部留白加大到按钮下沿，弹窗就不会开在按钮底下。
  // 这个数组由所有弹窗共用，Leaflet 在弹窗打开时才读它，所以按钮换行（窗口变窄、切换语言）后改它的值即可。
  const popupPadding = [5, 5];
  const popupOptions = { maxWidth: 300, autoPanPaddingTopLeft: popupPadding };
  const viewButtons = document.querySelector('.view-buttons');
  new ResizeObserver(() => {
    popupPadding[1] = viewButtons.offsetTop + viewButtons.offsetHeight + 6;
  }).observe(viewButtons);

  // 海峡中线只是示意：它没有法律地位，这里按常见的两端点近似画出。
  L.polyline([[27, 122], [23, 118]], { color: '#8a97ad', weight: 1, dashArray: '6 8', opacity: 0.6, interactive: false }).addTo(map);
  // 标注放在线的北段海面上，避免压住岛上的地名。
  const medianLabel = L.tooltip({ permanent: true, direction: 'right', offset: [6, 0], className: 'line-label' })
    .setLatLng([26.5, 121.5])
    .setContent(t('map.median'));
  map.openTooltip(medianLabel);

  // 线和面画在 Leaflet 的矢量层里，天然位于单位和事件标记之下。
  const overlayLayer = createOverlayLayer(map, getNow, popupOptions);
  const areaLayer = L.layerGroup().addTo(map);
  const unitLayer = L.layerGroup().addTo(map);
  const eventLayer = L.layerGroup().addTo(map);
  const markers = new Map();
  let openPlace = null;
  let unitSignature = '';

  function eventPopup(place, list) {
    const button = el('button', { type: 'button', text: t('map.viewAll', { n: list.length }) });
    button.addEventListener('click', () => onSelectPlace(place));
    return el('div', { class: 'popup' }, [
      el('h3', { text: placeName(place) }),
      el('div', { class: 'popup-sub', text: t(place.area ? 'map.area' : 'map.approx') }),
      el('ul', {}, list.slice(0, 5).map((event) =>
        el('li', {}, [
          el('a', { href: event.link, text: event.title }),
          el('span', { text: `${localized(event.publisher, event.publisherEn)} · ${relativeTime(event.time, getNow())}` }),
        ]),
      )),
      button,
    ]);
  }

  /** 按地点把事件聚成一个标记：数字是事件数，颜色取其中最高的烈度。 */
  function renderEvents(events, now = Date.now()) {
    const reopen = openPlace;
    eventLayer.clearLayers();
    areaLayer.clearLayers();
    markers.clear();

    const groups = new Map();
    for (const event of events) {
      if (!event.place) continue;
      const group = groups.get(event.place.id) ?? { place: event.place, list: [] };
      group.list.push(event);
      groups.set(event.place.id, group);
    }

    for (const { place, list } of groups.values()) {
      const severity = Math.max(...list.map((event) => event.severity));
      const fresh = list.some((event) => now - Date.parse(event.time) < FRESH_MS);
      const icon = L.divIcon({
        className: '',
        iconSize: [26, 26],
        iconAnchor: [13, 13],
        popupAnchor: [0, -12],
        html: el('div', { class: `ev-marker${fresh ? ' is-fresh' : ''}`, dataset: { sev: severity }, text: list.length > 99 ? '99+' : list.length }),
      });
      if (place.area) {
        L.circle([place.lat, place.lon], { radius: 45000, color: SEVERITY_COLORS[severity], weight: 1, dashArray: '4 6', fillOpacity: 0.05, interactive: false }).addTo(areaLayer);
      }
      const marker = L.marker([place.lat, place.lon], { icon, title: t('map.markerTitle', { name: placeName(place), n: list.length }), zIndexOffset: severity * 1000 })
        .bindPopup(() => eventPopup(place, list), popupOptions)
        .on('popupopen', () => { openPlace = place.id; })
        .on('popupclose', () => { if (openPlace === place.id) openPlace = null; })
        .addTo(eventLayer);
      markers.set(place.id, marker);
    }

    // 数据刷新会重建标记，把用户正在看的弹窗重新打开。
    if (reopen && markers.has(reopen)) markers.get(reopen).openPopup();
  }

  function renderUnits(units, enabledFactions) {
    // 数据、筛选和语言都没变时不重建，免得每次轮询都把用户打开的弹窗关掉。
    const next = JSON.stringify([units, [...enabledFactions].sort(), getLang()]);
    if (next === unitSignature) return;
    unitSignature = next;
    unitLayer.clearLayers();
    for (const unit of units) {
      if (!enabledFactions.has(unit.faction)) continue;
      const name = localized(unit.name, unit.nameEn);
      const detail = [t(`faction.${unit.faction}`), t(`unit.${unit.type}`), localized(unit.note, unit.noteEn)].filter(Boolean).join(' · ');
      const icon = L.divIcon({
        className: '',
        iconSize: [20, 20],
        iconAnchor: [10, 10],
        popupAnchor: [0, -10],
        html: unitGlyph(unit),
      });
      // 西经的基地（夏威夷）加 360 度，画在关岛东侧，而不是地图最左边。
      L.marker([unit.lat, unit.lon < 0 ? unit.lon + 360 : unit.lon], { icon, title: name, zIndexOffset: -1000 })
        .bindPopup(() =>
          el('div', { class: 'popup' }, [
            el('h3', { text: name }),
            el('div', { class: 'popup-sub', text: detail }),
            el('div', { class: 'popup-sub', text: t('map.unitNote') }),
          ]),
          popupOptions,
        )
        .addTo(unitLayer);
    }
  }

  /** 把地图移到某个地点并打开弹窗；该地点当前没有标记时返回 false。 */
  function focus(placeId) {
    const marker = markers.get(placeId);
    if (!marker) return false;
    map.flyTo(marker.getLatLng(), Math.max(map.getZoom(), 8), { duration: 0.6 });
    marker.openPopup();
    return true;
  }

  return {
    renderEvents,
    renderUnits,
    renderOverlays: overlayLayer.render,
    /** 语言切换后更新地图上固定的文字。 */
    refreshLabels() {
      medianLabel.setContent(t('map.median'));
      basemaps.refreshLabels();
    },
    focus,
    /** 缩小到能看到当前显示的全部单位（韩国、关岛、夏威夷、澳大利亚等都在内）。 */
    showAllUnits() {
      const points = unitLayer.getLayers().map((layer) => layer.getLatLng());
      if (points.length > 0) map.fitBounds(L.latLngBounds(points), { padding: [30, 30] });
    },
    resetView: () => map.setView(HOME.center, HOME.zoom),
  };
}
