// 底图：给 Esri 深灰底图重新上色（海面深蓝、陆地灰绿），并提供卫星影像作为备选。
import { el } from './format.js';
import { t } from './i18n.js';

const L = window.L;
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const STORAGE_KEY = 'tsm.basemap';
const FILTER_ID = 'basemap-recolor';
const SVG_NS = 'http://www.w3.org/2000/svg';

// 原始瓦片是近乎同色的深灰：实测海面亮度约 35，陆地 56 到 78，道路和城区更亮，两者之间没有其他像素。
// 这里按亮度把每一档映射到新的颜色：[原始亮度 0-255, 新颜色 RGB]，中间线性过渡。
// 配色目标：海面与陆地的亮度对比度（WCAG 算法）不低于 3。第一版只有 1.76，实际看上去仍是一片暗色。
const SEA = [9, 26, 48];
const LAND = [108, 114, 98];
const STOPS = [
  [0, SEA],
  [44, SEA],
  [50, [168, 182, 172]], // 海陆交界的过渡像素提亮，形成一条细的海岸线
  [56, LAND],
  [66, LAND],
  [72, [118, 124, 108]],
  [78, [130, 136, 120]],
  [100, [166, 170, 156]],
  [160, [214, 217, 206]],
  [255, [214, 217, 206]],
];

function tableValues(channel) {
  const values = [];
  for (let level = 0; level <= 255; level += 5) {
    const upper = STOPS.findIndex(([at]) => at >= level);
    const [x1, c1] = STOPS[upper];
    const [x0, c0] = STOPS[Math.max(0, upper - 1)];
    const mix = x1 === x0 ? 0 : (level - x0) / (x1 - x0);
    values.push(((c0[channel] + (c1[channel] - c0[channel]) * mix) / 255).toFixed(3));
  }
  return values.join(' ');
}

/** 在页面里放一个不可见的 SVG 滤镜，供深色底图的瓦片引用。 */
function installFilter() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.position = 'absolute';
  const filter = document.createElementNS(SVG_NS, 'filter');
  filter.id = FILTER_ID;
  // 默认在线性 RGB 下计算，颜色会对不上；这里按 sRGB 数值直接映射。
  filter.setAttribute('color-interpolation-filters', 'sRGB');
  const transfer = document.createElementNS(SVG_NS, 'feComponentTransfer');
  ['R', 'G', 'B'].forEach((name, channel) => {
    const func = document.createElementNS(SVG_NS, `feFunc${name}`);
    func.setAttribute('type', 'table');
    func.setAttribute('tableValues', tableValues(channel));
    transfer.append(func);
  });
  filter.append(transfer);
  svg.append(filter);
  document.body.append(svg);
}

const tiles = (path, options) => L.tileLayer(`${ESRI}/${path}/MapServer/tile/{z}/{y}/{x}`, { maxZoom: 16, ...options });
const ESRI_LINK = '<a href="https://www.esri.com/" target="_blank" rel="noopener noreferrer">Esri</a>';

function savedChoice() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * @param {object} map Leaflet 地图
 * @param {{onTileError: () => void}} handlers
 */
export function setupBasemaps(map, { onTileError }) {
  installFilter();
  // 地名标注单独放一层，位于阵营着色之上，免得地名被颜色盖住。
  const labelPane = map.createPane('labels');
  labelPane.style.zIndex = '300';
  labelPane.style.pointerEvents = 'none';

  const darkBase = tiles('Canvas/World_Dark_Gray_Base', { zIndex: 1, attribution: `Tiles &copy; ${ESRI_LINK} &mdash; Esri, DeLorme, NAVTEQ` });
  // 图层每次加入地图都会新建容器，所以在 add 事件里挂滤镜。
  darkBase.on('add', () => {
    darkBase.getContainer().style.filter = `url(#${FILTER_ID})`;
  });
  const imagery = tiles('World_Imagery', {
    zIndex: 1,
    className: 'tiles-imagery',
    attribution: `Tiles &copy; ${ESRI_LINK} &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community`,
  });
  for (const layer of [darkBase, imagery]) layer.once('tileerror', onTileError);

  // 地名标注是单独的透明图层，叠在底图之上。
  const basemaps = {
    dark: L.layerGroup([darkBase, tiles('Canvas/World_Dark_Gray_Reference', { pane: 'labels', className: 'tiles-labels' })]),
    satellite: L.layerGroup([imagery, tiles('Reference/World_Boundaries_and_Places', { pane: 'labels' })]),
  };

  const buttons = {
    dark: el('button', { type: 'button' }),
    satellite: el('button', { type: 'button' }),
  };
  const box = el('div', { class: 'basemap-switch', role: 'group' }, Object.values(buttons));
  let current = null;

  function select(id) {
    if (id === current) return;
    if (current) map.removeLayer(basemaps[current]);
    current = id;
    basemaps[id].addTo(map);
    for (const [key, button] of Object.entries(buttons)) button.setAttribute('aria-pressed', String(key === id));
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      // 存不下来也不影响本次切换。
    }
  }

  function refreshLabels() {
    box.setAttribute('aria-label', t('basemap.label'));
    buttons.dark.textContent = t('basemap.dark');
    buttons.satellite.textContent = t('basemap.satellite');
  }

  for (const [id, button] of Object.entries(buttons)) button.addEventListener('click', () => select(id));
  const control = L.control({ position: 'topleft' });
  control.onAdd = () => {
    // 点按钮时不要让地图也收到点击和双击缩放。
    L.DomEvent.disableClickPropagation(box);
    return box;
  };
  control.addTo(map);
  refreshLabels();
  select(savedChoice() === 'satellite' ? 'satellite' : 'dark');

  return { refreshLabels };
}
