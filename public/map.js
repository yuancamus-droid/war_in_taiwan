// 地图视图：底图、海面深浅、地名、事件图钉、基地标记和战线等标绘。Leaflet 由 index.html 以全局变量 L 引入。
import { setupBasemaps } from './basemap.js';
import { EVENT_COLOR, FACTION_COLORS } from './constants.js';
import { setupDepths } from './depths.js';
import { el, relativeTime } from './format.js';
import { getLang, localized, t } from './i18n.js';
import { MEDIAN } from './labels-data.js';
import { setupLabels } from './labels.js';
import { createOverlayLayer } from './overlays.js';
import { setupRoads } from './roads.js';
import { setupScale } from './scale.js';
import { eventPin, unitMark } from './symbols.js';
import { setupTerritories } from './territories.js';

const L = window.L;
const FRESH_MS = 60 * 60 * 1000;
// 默认视野：台湾海峡。手机上地图窄，往岛这边挪一点，从台北到恒春才放得下。
const home = () => ({ center: window.innerWidth <= 760 ? [23.9, 120.5] : [24.2, 120.6], zoom: 7 });
// 基地标记的直径，与 map.css 里按缩放级别写的尺寸一致；点击范围另由透明的外框补足。
const unitPx = (zoom) => (zoom <= 5 ? 9 : zoom <= 7 ? 16 : 20);
const UNIT_HIT = 28;
// 远景里相距不到 MERGE_PX 像素的事件图钉合成一个。
const MERGE_ZOOM = 5;
const MERGE_PX = 30;
const placeName = (place) => localized(place.name, place.nameEn);
// 系统设了“减少动态效果”时直接跳过去。
const flight = () => ({ duration: 0.6, animate: !matchMedia('(prefers-reduced-motion: reduce)').matches });

/** 单位符号：颜色直接取自所属方，新增阵营时不用再写 CSS。 */
function unitNode(unit) {
  const node = el('div', { class: 'unit-marker', dataset: { faction: unit.faction } }, [unitMark(unit.type)]);
  node.style.setProperty('--side', FACTION_COLORS[unit.faction]);
  return node;
}

const unitIcon = (unit) => L.divIcon({ className: 'unit-hit', iconSize: [UNIT_HIT, UNIT_HIT], popupAnchor: [0, -8], html: unitNode(unit) });

/**
 * @param {{onSelectPlace: (place: object) => void, onTiles: (failed: boolean) => void, getNow: () => number}} handlers
 *        onTiles 报告底图是否大半取不到；getNow 返回按服务器时钟校正过的当前时间。
 */
export function createMapView({ onSelectPlace, onTiles, getNow }) {
  const container = document.getElementById('map');
  // 最大级别随底图变，见 basemap.js。双指放大到头就停住：冲过头再弹回，陆地会整片消失一下。
  const map = L.map(container, { ...home(), minZoom: 3, maxZoom: 14, zoomControl: false, bounceAtZoomLimits: false });
  L.control.zoom({ position: 'topright' }).addTo(map);
  // 按钮排在标记前面：键盘不用先走过一百多个标记。
  container.prepend(container.querySelector('.leaflet-control-container'));
  // 图源要求署名一直看得见，但不必压在画面上：挪到地图下沿外面。
  map.attributionControl.setPrefix('');
  document.getElementById('map-credit').append(map.attributionControl.getContainer());
  // 样式表按缩放级别取舍细节（见 map.css），11 级以上画法相同；看得清街道以后，提醒标记的位置没有那么准。
  const markZoom = () => {
    container.dataset.zoom = Math.min(11, map.getZoom());
    if (map.getZoom() < 12) delete container.dataset.near;
    else container.dataset.near = map.getZoom() < 14 ? 'town' : 'street';
  };
  map.on('zoomend', markZoom);
  markZoom();
  // 图例和说明填进来以后地图会变矮，手机上还会随布局变化：尺寸变了，中心不变。
  new ResizeObserver(() => map.invalidateSize()).observe(container);

  const depths = setupDepths(map);
  const basemaps = setupBasemaps(map, {
    onTiles,
    // 卫星影像自带海面，深浅只在地形图上画。
    onChange: (id) => (id === 'terrain' ? depths.addTo(map) : depths.remove()),
  });
  // 陆地按实际控制方着色，始终显示。
  const territories = setupTerritories(map);
  const roads = setupRoads(map, { roads: ['#684630', '#684630', '#8f6f5b', '#e9ddcb', '#fffffa', '#fffffa'], minor: '#fffffa', edge: 'rgb(74 52 38 / 0.55)', ink: '#14202b' });
  const scale = setupScale(map);
  // 断网时没取到的图，恢复联网后不会自己补上；显卡进程重启后，画好的图会全部清空。都重画一遍。道路在远景里不画，不能叫它。
  const redraw = () => map.eachLayer((layer) => layer instanceof L.GridLayer && !(map.getZoom() < layer.options.minZoom) && layer.redraw());
  window.addEventListener('online', redraw);
  container.addEventListener('contextrestored', redraw, true);

  const unitLayer = L.layerGroup();
  const eventLayer = L.layerGroup();
  const areaLayer = L.layerGroup().addTo(map);
  const labels = setupLabels(
    map,
    () => {
      const half = unitPx(map.getZoom()) / 2;
      return [
        ...eventLayer.getLayers().map((marker) => {
          const [w, h] = marker.options.icon.options.iconSize;
          // 图钉的主体和尖角分开算，地名可以贴着尖角写。
          return { at: marker.getLatLng(), boxes: [[-w / 2, -h, w / 2, -8], [-2, -8, 2, 0]] };
        }),
        ...unitLayer.getLayers().map((marker) => ({ at: marker.getLatLng(), half, boxes: [[-half, -half, half, half]] })),
      ];
    },
    (zoom) => overlayLayer.drawn(zoom),
  );
  // 排在标绘名称后面：键盘先走到名称，再走一百多个基地。
  map.createPane('bases');
  L.polyline(MEDIAN, { className: 'median-line', weight: 1.4, dashArray: '14 5 2 5', interactive: false }).addTo(map);

  // 视野按钮和底图切换都放进左上角的控件栏。弹窗打开时 Leaflet 会平移地图让它完整露出；
  // 顶部留白加大到左右两组按钮的下沿，弹窗就不会开在按钮底下。写在 Leaflet 弹窗的默认选项上：单个弹窗绑定时会抄走一份，之后转屏就不再更新。
  const corner = container.querySelector('.leaflet-top.leaflet-left');
  const viewButtons = document.querySelector('.view-buttons');
  corner.append(viewButtons);
  L.DomEvent.disableClickPropagation(viewButtons);
  const popupPadding = [8, 8];
  const popupOptions = Object.assign(L.Popup.prototype.options, { autoPanPaddingTopLeft: popupPadding, autoPanPaddingBottomRight: [8, 8] });
  new ResizeObserver(() => {
    const top = Math.max(corner.offsetHeight, container.querySelector('.leaflet-top.leaflet-right').offsetHeight);
    popupPadding[1] = top + 6;
    // 手机上地图只占半屏，弹窗太高就在里面滚动。
    popupOptions.maxHeight = Math.max(160, container.clientHeight - top - 60);
    popupOptions.maxWidth = Math.min(300, container.clientWidth - 54);
  }).observe(container);

  const overlayLayer = createOverlayLayer(map, getNow);
  unitLayer.addTo(map);
  eventLayer.addTo(map);
  const markers = new Map();
  let openPlace = null;
  let focused = null;
  // 远景里图钉会合并，列表点选时按这张表找地点的位置。
  const spots = new Map();
  let shown = { events: [], now: Date.now() };
  let eventSignature = '';
  let unitSignature = '';

  function eventPopup(place, list) {
    const button = el('button', { class: 'button', type: 'button', text: t('map.viewAll', { n: list.length }) });
    button.addEventListener('click', () => onSelectPlace(place));
    return el('div', { class: 'popup' }, [
      el('h3', { text: placeName(place) }),
      // 不写经纬度：那只是地名的位置，写出来会被当成事发地点。
      el('p', { class: 'popup-sub', text: t(place.area ? 'map.area' : 'map.approx') }),
      el('ul', {}, list.slice(0, 5).map((event) =>
        el('li', {}, [
          el('a', { href: event.link, text: event.title }),
          el('span', { text: [localized(event.publisher, event.publisherEn), relativeTime(event.time, getNow())].join(t('list.comma')) }),
        ]),
      )),
      button,
    ]);
  }

  /** 远景里把挨得太近的地点并成一个，要紧的留在原位。 */
  function mergeNear(groups, zoom) {
    const merged = [];
    for (const group of [...groups].sort((a, b) => b.severity - a.severity || b.list.length - a.list.length)) {
      const at = map.project([group.place.lat, group.place.lon], zoom);
      const near = merged.find((other) => other.at.distanceTo(at) < MERGE_PX);
      if (near) {
        near.list = [...near.list, ...group.list];
        near.merged = true;
      } else merged.push({ ...group, at });
    }
    return merged;
  }

  /** 按地点把事件聚成一个图钉：数字是事件数，形状取其中最高的烈度。 */
  function renderEvents(events, now = Date.now()) {
    shown = { events, now };
    const places = new Map();
    for (const event of events) {
      if (!event.place) continue;
      const group = places.get(event.place.id) ?? { place: event.place, list: [], severity: 0 };
      group.list.push(event);
      group.severity = Math.max(group.severity, event.severity);
      places.set(event.place.id, group);
    }
    const zoom = map.getZoom();
    const far = zoom <= MERGE_ZOOM;
    const groups = far ? mergeNear(places.values(), zoom) : [...places.values()];

    const isFresh = (event) => now - Date.parse(event.time) < FRESH_MS;
    // 内容和语言都没变时不重建，免得每次轮询都打断正在看的弹窗、把拖开的地图拽回去。
    const next = JSON.stringify([getLang(), far && zoom, ...groups.map(({ place, list }) => [place.id, list.map((event) => event.id), list.some(isFresh)])]);
    if (next === eventSignature) return;
    eventSignature = next;
    const reopen = openPlace;
    eventLayer.clearLayers();
    areaLayer.clearLayers();
    markers.clear();
    spots.clear();
    for (const { place } of places.values()) {
      spots.set(place.id, [place.lat, place.lon]);
      if (place.area) {
        L.circle([place.lat, place.lon], { className: 'event-area', radius: 45000, color: EVENT_COLOR, weight: 1.4, dashArray: '6 5', fill: false, interactive: false }).addTo(areaLayer);
      }
    }

    for (const { place, list, severity, merged } of groups) {
      const { node, width, height } = eventPin(severity, list.length, list.some(isFresh));
      const icon = L.divIcon({
        className: '',
        iconSize: [width, height],
        iconAnchor: [width / 2, height],
        popupAnchor: [0, 4 - height],
        html: el('div', { class: 'ev-marker', dataset: { sev: severity } }, [node]),
      });
      const title = merged ? t('map.clusterTitle', { n: list.length }) : t('map.markerTitle', { name: placeName(place), n: list.length });
      const marker = L.marker([place.lat, place.lon], { icon, title, zIndexOffset: severity * 1000 }).addTo(eventLayer);
      if (merged) {
        // 键盘按回车也能放大；放大后图钉会重建，焦点交给地图。
        marker.on('click keypress', ({ originalEvent: { type, key } }) => {
          if (type === 'keypress' && key !== 'Enter') return;
          if (type === 'keypress') map.once('zoomend', () => container.focus({ preventScroll: true }));
          map.flyTo(marker.getLatLng(), MERGE_ZOOM + 2, flight());
        });
        continue;
      }
      marker
        .bindPopup(() => eventPopup(place, list))
        .on('popupopen', () => { openPlace = place.id; })
        .on('popupclose', () => { if (openPlace === place.id) openPlace = null; });
      markers.set(place.id, marker);
    }
    labels.refresh();

    // 数据刷新会重建标记，把用户正在看的弹窗重新打开。
    if (reopen && markers.has(reopen)) markers.get(reopen).openPopup();
  }
  map.on('zoomend', () => renderEvents(shown.events, shown.now));

  // 键盘打开的弹窗：焦点跟进去，关掉时还给原来的标记或标签。标签会重建，按编号找回。
  map.on('popupopen', ({ popup }) => {
    popup.getElement().querySelector('.leaflet-popup-close-button').setAttribute('aria-label', t('action.close'));
    const from = document.activeElement;
    if (from === container || !container.contains(from) || !from.matches(':focus-visible')) return;
    const node = popup.getElement();
    node.tabIndex = -1;
    node.setAttribute('role', 'dialog');
    node.setAttribute('aria-label', node.querySelector('h3').textContent);
    node.focus({ preventScroll: true });
    popup.once('remove', () => {
      if (document.activeElement !== document.body && !node.contains(document.activeElement)) return;
      const back = from.isConnected ? from : [...container.querySelectorAll('.map-tag')].find((tag) => tag.dataset.key === from.dataset.key);
      (back ?? container).focus({ preventScroll: true });
    });
  });

  function renderUnits(units, enabledFactions) {
    // 数据、筛选和语言都没变时不重建，免得每次轮询都把用户打开的弹窗关掉。
    const next = JSON.stringify([units, [...enabledFactions].sort(), getLang()]);
    if (next === unitSignature) return;
    unitSignature = next;
    unitLayer.clearLayers();
    for (const unit of units) {
      if (!enabledFactions.has(unit.faction)) continue;
      const name = localized(unit.name, unit.nameEn);
      const note = localized(unit.note, unit.noteEn);
      // 西经的基地（夏威夷）加 360 度，画在关岛东侧，而不是地图最左边。
      L.marker([unit.lat, unit.lon < 0 ? unit.lon + 360 : unit.lon], { pane: 'bases', icon: unitIcon(unit), title: name })
        .bindPopup(() =>
          el('div', { class: 'popup' }, [
            el('h3', { text: name }),
            el('p', { class: 'popup-kind' }, [unitNode(unit), `${t(`faction.${unit.faction}`)} ${t(`unit.${unit.type}`)}`]),
            note ? el('p', { text: note }) : null,
            el('p', { class: 'popup-sub', text: t('map.unitNote') }),
          ]))
        .addTo(unitLayer);
    }
    labels.refresh();
  }

  const openFocused = () => markers.get(focused)?.openPopup();

  /** 把地图移到某个地点并打开弹窗；该地点当前没有标记时返回 false。 */
  function focus(placeId) {
    const spot = spots.get(placeId);
    if (!spot) return false;
    focused = placeId;
    // 飞到之后再开弹窗：飞行途中打开的话，Leaflet 不会为它让位，上半截会被切掉。
    map.off('moveend', openFocused);
    const how = flight();
    map.flyTo(spot, Math.max(map.getZoom(), 8), how);
    // 不做动画的话，这时已经到了，moveend 也报过了。
    if (how.animate) map.once('moveend', openFocused);
    else openFocused();
    return true;
  }

  return {
    renderEvents,
    renderUnits,
    renderOverlays(overlays, enabledKinds) {
      if (!overlayLayer.render(overlays, enabledKinds)) return;
      territories.setHeld(overlays.filter(({ kind }) => kind === 'held' && enabledKinds.has(kind)));
      labels.refresh();
    },
    /** 语言切换后更新地图上固定的文字。 */
    refreshLabels() {
      for (const [way, text] of [['in', t('map.zoomIn')], ['out', t('map.zoomOut')]]) {
        const button = container.querySelector('.leaflet-control-zoom-' + way);
        button.title = text;
        button.setAttribute('aria-label', text);
      }
      basemaps.refreshLabels();
      scale.refresh();
      roads.refresh();
      labels.refresh();
    },
    focus,
    /** 缩小到能看到当前显示的全部单位（韩国、关岛、夏威夷、澳大利亚等都在内）。 */
    showAllUnits() {
      const points = unitLayer.getLayers().map((layer) => layer.getLatLng());
      if (points.length > 0) map.fitBounds(L.latLngBounds(points), { padding: [30, 30] });
    },
    resetView: () => map.setView(home().center, home().zoom),
    closePopup: () => map.closePopup(),
  };
}
