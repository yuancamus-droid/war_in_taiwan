// 势力范围着色。“色块”打开时，陆地按所属方整块上色；关掉后只沿岸线留一圈色带，露出地形本来的颜色。
// 占领区一直画，打开时和所属方的陆地同样浓，关掉时淡一些。
// 数据由 scripts/build-territories.mjs 从 Natural Earth 生成，边界经过简化，仅为示意。
import { landShare, loadRelief, RELIEF_ZOOM } from './basemap.js';
import { FACTION_COLORS } from './constants.js';
import { el } from './format.js';
import { addIslets } from './islets.js';
import { canRead } from './tiles.js';

const L = window.L;
const STORAGE_KEY = 'tsm.blocks';
const TILE = 256;
// 多边形简化过，描一圈约 3 公里的边，才盖得住真实岸线上的陆地。
const REACH = 0.06 / 360;

/** 经纬度多边形换成整个世界为 1×1 的路径，每张瓦片平移缩放后直接画。 */
function toShape(rings, faction, reach) {
  const path = new Path2D();
  const xs = [];
  const ys = [];
  for (const ring of rings) {
    ring.forEach(([lon, lat], i) => {
      const x = lon / 360 + 0.5;
      const y = 0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI);
      path[i ? 'lineTo' : 'moveTo'](x, y);
      xs.push(x);
      ys.push(y);
    });
    path.closePath();
  }
  const [left, right] = xs.reduce(([min, max], x) => [Math.min(min, x), Math.max(max, x)], [Infinity, -Infinity]);
  const [top, bottom] = ys.reduce(([min, max], y) => [Math.min(min, y), Math.max(max, y)], [Infinity, -Infinity]);
  return { path, reach, color: FACTION_COLORS[faction], box: [left - reach, top - reach, right + reach, bottom + reach] };
}

/**
 * 画一张色块瓦片：先填多边形，再按地形瓦片裁出真实岸线，画得粗一些也不会溢到海里。
 * 取不到地形瓦片时照样填，占领区改用陆地轮廓裁：底下垫的陆地（map.css 的 territory-land）用的是同一份轮廓，边界对得上。
 */
async function paint(canvas, { x, y, z }, options) {
  const zoom = z + options.zoomOffset;
  const turn = (canvas.turn = (canvas.turn ?? 0) + 1);
  const needed = canRead && (options.held.length > 0 || (options.on && options.sides.length > 0));
  // 取过的瓦片留在画布上，开关色块时一次换好；没取到的下次重画再取。
  const tile = needed ? (canvas.relief ??= loadRelief(zoom, x, y).catch(() => (canvas.relief = null))) : null;
  // 网慢时不干等：先照取不到的样子画上，瓦片来了再按真实岸线重画。
  const relief = tile && (await Promise.race([tile, new Promise((done) => setTimeout(done, 1500, null))]));
  if (tile && !relief) tile.then((late) => late && canvas.repaint());
  // 等瓦片的时候又要求重画了，就只画最后那一次。
  if (turn !== canvas.turn) return;
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  pen.setTransform(1, 0, 0, 1, 0, 0);
  pen.clearRect(0, 0, TILE, TILE);
  let land = null;
  if (relief) {
    pen.drawImage(relief, 0, 0, TILE, TILE);
    land = pen.getImageData(0, 0, TILE, TILE).data;
    pen.clearRect(0, 0, TILE, TILE);
  }
  const count = 2 ** zoom;
  // 夏威夷的经度记成 180 度以上，要往东多看一圈。
  for (const column of [x, x + count]) {
    pen.setTransform(TILE * count, 0, 0, TILE * count, -TILE * column, -TILE * y);
    const here = ({ box }) => box[0] * count < column + 1 && box[2] * count > column && box[1] * count < y + 1 && box[3] * count > y;
    const fill = ({ path, color, reach, alpha = 1 }) => {
      pen.fillStyle = pen.strokeStyle = color;
      pen.globalAlpha = 1;
      if (alpha < 1) {
        // 画得淡的先擦掉原来那一方的颜色，不然两种颜色混在一起，看不出是谁的。
        pen.globalCompositeOperation = 'destination-out';
        pen.fill(path);
        pen.globalCompositeOperation = 'source-over';
      }
      pen.globalAlpha = alpha;
      pen.fill(path);
      if (!reach || !land) return;
      pen.lineWidth = reach;
      pen.stroke(path);
    };
    const sides = options.sides.filter(here);
    if (options.on) sides.forEach(fill);
    pen.save();
    if (!land) {
      const outline = new Path2D();
      for (const { path } of sides) outline.addPath(path);
      pen.clip(outline);
    }
    options.held.filter(here).forEach(fill);
    pen.restore();
  }
  if (!land) return;
  const picture = pen.getImageData(0, 0, TILE, TILE);
  const { data } = picture;
  // 没涂到颜色的像素不用管。
  for (let i = 0; i < land.length; i += 4) if (data[i + 3]) data[i + 3] *= Math.min(1, landShare(land, i) * 2);
  pen.putImageData(picture, 0, 0);
}

const BlockTiles = L.GridLayer.extend({
  createTile(coords, done) {
    const canvas = el('canvas', { width: TILE, height: TILE });
    canvas.repaint = () => paint(canvas, coords, this.options);
    canvas.repaint().then(() => {
      canvas.complete = true;
      done(null, canvas);
    });
    return canvas;
  },
});

/**
 * @param {object} map Leaflet 地图
 * @returns {{setHeld: (overlays: object[]) => void}} setHeld 换掉现在画着的占领区
 */
export function setupTerritories(map) {
  const button = document.getElementById('toggle-blocks');
  // 各层的上下顺序、线宽和浓淡都写在 map.css 里，随底图和缩放级别变化。
  for (const name of ['land', 'territories', 'blocks']) map.createPane(name).style.pointerEvents = 'none';
  const fine = L.Browser.retina ? 1 : 0;
  const blocks = new BlockTiles({ pane: 'blocks', maxZoom: 17, maxNativeZoom: RELIEF_ZOOM - fine, tileSize: TILE / 2 ** fine, zoomOffset: fine });
  Object.assign(blocks.options, { on: true, sides: [], held: [] });
  try {
    blocks.options.on = localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    // 读不到就用默认值。
  }
  blocks.addTo(map);

  /** 在原来的画布上重画，颜色不会先褪掉再回来。 */
  function draw() {
    map.getContainer().dataset.blocks = blocks.options.on ? 'on' : 'off';
    button.setAttribute('aria-pressed', String(blocks.options.on));
    for (const canvas of blocks.getContainer().querySelectorAll('canvas')) canvas.repaint();
  }
  button.addEventListener('click', () => {
    blocks.options.on = !blocks.options.on;
    draw();
    try {
      localStorage.setItem(STORAGE_KEY, blocks.options.on ? 'on' : 'off');
    } catch {
      // 存不下来也不影响本次切换。
    }
  });
  draw();

  const addLayer = (data, name, style) => {
    // 多画半屏，拖动时视野边缘才不会露白。
    L.geoJSON(data, { pane: name, interactive: false, smoothFactor: 1.5, renderer: L.svg({ pane: name, padding: 0.5 }), style }).addTo(map);
  };

  fetch('/territories.json')
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then((data) => {
      addLayer(data, 'territories', ({ properties: { faction } }) => ({ className: 'territory', color: FACTION_COLORS[faction], opacity: 1, fill: false }));
      // 小岛只是一个个圆，描出色带会像标记，所以在色带之后才并进来。
      addIslets(data);
      addLayer(data, 'land', { className: 'territory-land', fillOpacity: 1 });
      // 小岛排在最后，压在邻近大陆描出来的边上；它们的圆已经留了余量，自己不再描边。
      blocks.options.sides = data.features.flatMap(({ properties: { faction, islets }, geometry }) =>
        (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates).map((rings) => toShape(rings, faction, islets ? 0 : REACH)));
      draw();
    })
    .catch((error) => {
      // 着色数据缺失时地图照常可用，只是陆地不着色。
      console.warn(`territories.json 加载失败：${error.message}`);
    });

  return {
    setHeld(overlays) {
      if (overlays.length === 0 && blocks.options.held.length === 0) return;
      // AI 越没把握，画得越淡。
      blocks.options.held = overlays.map(({ points, faction, confidence }) => ({ ...toShape([points.map(([lat, lon]) => [lon, lat])], faction, 0), alpha: { low: 0.5, medium: 0.75 }[confidence] ?? 1 }));
      draw();
    },
  };
}
