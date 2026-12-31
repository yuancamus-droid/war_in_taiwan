// 底图：地形图（平原浅黄、山地绿色，海面透明，露出下面的水深颜色）和卫星影像。
import { el } from './format.js';
import { t } from './i18n.js';
import { canRead, imageryTiles } from './tiles.js';

const L = window.L;
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const STORAGE_KEY = 'tsm.basemap';
const TILE = 256;
const COAST = [58, 92, 104];
const LOWLAND = [244, 240, 200];
// 自然地形图只到 8 级，再放大就取上一级瓦片里对应的一小块拉大。
const PHYSICAL_ZOOM = 8;
// 影像能看清街道；地形瓦片只到 RELIEF_ZOOM 级，再放大一级就开始糊。
const MAX_ZOOM = { terrain: 14, satellite: 17 };
export const RELIEF_ZOOM = 13;

const loadTile = (path, zoom, x, y) =>
  new Promise((resolve, reject) => {
    const image = new Image();
    // 瓦片服务器允许跨域读取，画布才能取到像素。
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('瓦片加载失败'));
    // blankTile=false：没有图时回 404，而不是一张写着“暂无数据”的灰图，那会被当成陆地。
    image.src = ESRI + '/' + path + '/MapServer/tile/' + zoom + '/' + y + '/' + x + '?blankTile=false';
  });

/** 地形瓦片。深海一带 11 级以上没有图，取上一级里对应的四分之一放大。 */
export const loadRelief = (zoom, x, y) =>
  loadTile('World_Shaded_Relief', zoom, x, y).catch(async (error) => {
    if (zoom <= 10) throw error;
    const wider = await loadRelief(zoom - 1, x >> 1, y >> 1);
    const canvas = el('canvas', { width: TILE, height: TILE });
    canvas.getContext('2d').drawImage(wider, ((x % 2) * TILE) / 2, ((y % 2) * TILE) / 2, TILE / 2, TILE / 2, 0, 0, TILE, TILE);
    return canvas;
  });

/** 地形瓦片里第 i 个像素有几分是陆地。红减蓝：海面约 -59，陆地不低于 0，中间是岸线。 */
export const landShare = (data, i) => Math.min(1, Math.max(0, (data[i] - data[i + 2] + 45) / 34));

/**
 * 画一张陆地瓦片，海面留空。
 * @param {HTMLImageElement | HTMLCanvasElement} relief 地形瓦片：没有文字，海面是一种纯蓝，用来分海陆和补山影
 * @param {HTMLImageElement | null} colour 自然地形瓦片；取不到时整块用平原的颜色
 */
function paintLand(canvas, relief, colour, x, y, up) {
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  let colours = null;
  if (colour) {
    const part = TILE / 2 ** up;
    pen.drawImage(colour, (x % 2 ** up) * part, (y % 2 ** up) * part, part, part, 0, 0, TILE, TILE);
    colours = pen.getImageData(0, 0, TILE, TILE).data;
  }
  pen.drawImage(relief, 0, 0, TILE, TILE);
  const picture = pen.getImageData(0, 0, TILE, TILE);
  const { data } = picture;
  for (let i = 0; i < data.length; i += 4) {
    const land = landShare(data, i);
    // 海面占了一大半，直接留空，省一半时间。
    if (land === 0) {
      data[i + 3] = 0;
      continue;
    }
    const coast = 1 - Math.abs(2 * land - 1);
    // 两套瓦片的岸线对不齐，岸边落在对方海里的像素补成平原色。
    const known = colours && colours[i] - colours[i + 2] > -40;
    // 自然地形图自带山影，拉大后会糊，才用地形瓦片补上；平地的亮度约 211。
    const shade = up || !known ? Math.min(1.08, data[i + 1] / 211) ** 1.6 : 1;
    for (let c = 0; c < 3; c += 1) {
      const base = (known ? colours[i + c] : LOWLAND[c]) * shade;
      data[i + c] = base + (COAST[c] - base) * coast;
    }
    data[i + 3] = 255 * Math.min(1, land * 2);
  }
  pen.putImageData(picture, 0, 0);
}

const TerrainLand = L.GridLayer.extend({
  createTile({ x, y, z }, done) {
    const canvas = el('canvas', { width: TILE, height: TILE });
    if (!canRead) {
      // 分不出海陆，瓦片留空，露出下面自带的陆地轮廓。
      canvas.complete = true;
      setTimeout(done, 0, null, canvas);
      return canvas;
    }
    // 高分屏取大一级的瓦片，缩一半显示（见 setupBasemaps）。
    const zoom = z + this.options.zoomOffset;
    const up = Math.max(0, zoom - PHYSICAL_ZOOM);
    Promise.all([loadRelief(zoom, x, y), loadTile('World_Physical_Map', zoom - up, x >> up, y >> up).catch(() => null)]).then(
      ([relief, colour]) => {
        paintLand(canvas, relief, colour, x, y, up);
        // Leaflet 按 img 的 complete 判断瓦片是否已载入；画布没有这个属性，缺了它缩放时会先闪白。
        canvas.complete = true;
        done(null, canvas);
      },
      (error) => done(error, canvas),
    );
    return canvas;
  },
});

function savedChoice() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** 每批瓦片载入后，报告视野里有几张没取到。偶尔缺一张和整个服务连不上，要分开处理。 */
function watchTiles(layer, report) {
  const tiles = new Map();
  let zoom = 0;
  const key = ({ x, y, z }) => x + '/' + y + '/' + z;
  layer.on('tileload tileerror', ({ type, coords, tile }) => {
    // 已经撤走的瓦片这时才失败，不算。
    if (!tile.isConnected) return;
    zoom = coords.z;
    tiles.set(key(coords), { z: coords.z, ok: type === 'tileload' });
  });
  layer.on('tileunload', ({ coords }) => tiles.delete(key(coords)));
  // 刚缩放完，上一级的旧瓦片还没撤走，不算在内。
  layer.on('load', () => {
    const current = [...tiles.values()].filter(({ z }) => z === zoom);
    report(current.filter(({ ok }) => !ok).length, current.length);
  });
}

/**
 * @param {object} map Leaflet 地图
 * @param {{onTiles: (failed: boolean) => void, onChange: (id: string) => void}} handlers
 */
export function setupBasemaps(map, { onTiles, onChange }) {
  const fine = L.Browser.retina ? 1 : 0;
  const land = new TerrainLand({ className: 'tiles-terrain', maxZoom: 17, maxNativeZoom: RELIEF_ZOOM - fine, tileSize: TILE / 2 ** fine, zoomOffset: fine, attribution: 'US National Park Service' });
  const imagery = imageryTiles();
  // 有一张陆地瓦片取不到，就把自带的陆地轮廓垫在下面补上；过半取不到才提示。重新取到后两样都自动撤掉。
  watchTiles(land, (failed, total) => {
    map.getContainer().dataset.land = failed || !canRead ? 'fallback' : 'tiles';
    onTiles(failed * 2 > total);
  });
  watchTiles(imagery, (failed, total) => onTiles(failed * 2 > total));
  // 头一批瓦片到齐之前也先垫上：网慢的时候，陆地不能是空的。
  map.getContainer().dataset.land = 'fallback';
  const basemaps = { terrain: land, satellite: imagery };

  const buttons = { terrain: el('button', { type: 'button' }), satellite: el('button', { type: 'button' }) };
  const box = el('div', { class: 'basemap-switch', role: 'group' }, Object.values(buttons));
  let current = null;

  function select(id) {
    if (id === current) return;
    if (current) map.removeLayer(basemaps[current]);
    current = id;
    basemaps[id].addTo(map);
    map.getContainer().dataset.basemap = id;
    map.setMaxZoom(MAX_ZOOM[id]);
    // 道路只画在地形图上，不画在影像上（roads.js）。
    map.fire('baselayerchange');
    for (const [key, button] of Object.entries(buttons)) button.setAttribute('aria-pressed', String(key === id));
    onChange(id);
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      // 存不下来也不影响本次切换。
    }
  }

  function refreshLabels() {
    box.setAttribute('aria-label', t('basemap.label'));
    buttons.terrain.textContent = t('basemap.terrain');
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
  select(savedChoice() === 'satellite' ? 'satellite' : 'terrain');

  return { refreshLabels };
}
