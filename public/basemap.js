// 底图：地形图（海面透明，露出下面的水深颜色）和卫星图，图片都是自带的。
import { el } from './format.js';
import { t } from './i18n.js';
import { CREDIT, drawTile, loadTile, SIZE } from './tiles.js';

const L = window.L;
const STORAGE_KEY = 'tsm.basemap';
// 陆地图最细做到 13 级，卫星图做到 14 级，都只让再多放大一级，再大就糊了。
const MAX_ZOOM = { terrain: 14, satellite: 15 };

const OwnTiles = L.GridLayer.extend({
  createTile({ x, y, z }, done) {
    const canvas = el('canvas', { width: SIZE, height: SIZE });
    loadTile(this.options.set, z + this.options.zoomOffset, x, y).then(
      (tile) => {
        drawTile(canvas.getContext('2d'), tile);
        canvas.got = tile.rough ? 'rough' : tile.image ? 'ok' : 'sea';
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

/**
 * 盯着视野里的瓦片。这一级的都到齐了，报告几张没取到、几张只取到粗图、一共几张；整格是海的没有去取，不算。
 * 缩小地图后四周的新图还没到，或者图全部撤掉重取时，先报告 null。
 */
function watchTiles(layer, report) {
  const tiles = new Map();
  let zoom;
  const key = ({ x, y, z }) => x + '/' + y + '/' + z;
  const check = () => {
    zoom = layer._tileZoom;
    // 刚缩放完，上一级的旧瓦片还没撤走，不算在内。
    const all = [...tiles.values()].filter(({ z }) => z === zoom);
    const count = (...kinds) => all.filter(({ got }) => kinds.includes(got)).length;
    if (!count(undefined)) report({ lost: count('lost'), rough: count('rough'), total: count('lost', 'rough', 'ok') });
  };
  layer.on('tileloadstart', ({ coords }) => {
    if (coords.z < zoom || !tiles.size) report(null);
    zoom = coords.z;
    tiles.set(key(coords), { z: zoom });
  });
  layer.on('tileload tileerror', ({ type, coords, tile }) => {
    // 已经撤走的瓦片这时才失败，不算。
    if (!tile.isConnected) return;
    tiles.set(key(coords), { z: coords.z, got: type === 'tileload' ? tile.got : 'lost' });
    check();
  });
  layer.on('tileunload', ({ coords }) => {
    tiles.delete(key(coords));
    check();
  });
}

/**
 * @param {object} map Leaflet 地图
 * @param {{onTiles: (failed: boolean) => void, onChange: (id: string) => void}} handlers
 */
export function setupBasemaps(map, { onTiles, onChange }) {
  // 图是 512 像素的：普通屏原样显示；高分屏取大一级的图，缩一半显示。
  const fine = L.Browser.retina ? 1 : 0;
  const own = (set, className) => new OwnTiles({ set, className, minNativeZoom: 3 - fine, maxZoom: 15, tileSize: SIZE / 2 ** fine, zoomOffset: fine - 1, keepBuffer: 1, attribution: CREDIT[set] });
  const land = own('relief', 'tiles-terrain');
  const imagery = own('sat', 'tiles-imagery');
  const hint = ({ lost, rough, total }) => onTiles((lost + rough) * 2 > total);
  // 有陆地瓦片还没到、或者取不到，就把自带的陆地轮廓垫在下面补上；大半没取到才提示。取到后两样都自动撤掉。
  watchTiles(land, (got) => {
    map.getContainer().dataset.land = got?.lost === 0 ? 'tiles' : 'fallback';
    if (got) hint(got);
  });
  watchTiles(imagery, (got) => got && hint(got));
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
