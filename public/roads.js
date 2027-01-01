// 道路：放大后画在非卫星的底图上。线条和路名来自 OpenStreetMap，文件在 maps/roads/ 里，由 scripts/maps/build_roads.py 生成。
import { el } from './format.js';
import { getLang } from './i18n.js';
import { ROADS } from './roads-index.js';
import { has, SIZE } from './tiles.js';

const L = window.L;
// 从这一级开始画；更远处只看得到一团线，还会和战线抢眼。
const FROM = 9;
// 两套文件里一张瓦片横竖各分多少单位。没做街道的地方，粗的那套一直用到 14 级，要分得细，线才不成台阶。
const UNITS = { 8: 8192, 11: 2048 };
// 留最近取的这么多个文件。
const KEEP = 24;
const [STREET, FERRY, RAIL, RAMP] = [5, 6, 7, 8];
// 每一类路（高速、快速、干道、次干道、支路、街道……）在 9～14 级各画多粗，0 是不画。
const WIDTHS = [
  [3, 3.2, 3, 3.4, 4.8, 7],
  [2.6, 2.8, 2.6, 3.2, 4.4, 6.5],
  [2, 2.2, 1.9, 2.4, 3.4, 5.2],
  [0.9, 1.4, 1.3, 1.8, 2.6, 4.2],
  [0, 0, 0.9, 1.3, 2, 3.2],
  [0, 0, 0, 0, 1.1, 2],
  [0, 0, 1, 1, 1.2, 1.4],
  [0, 0.7, 0.8, 1, 1.2, 1.4],
  [0, 0, 0, 0, 1.8, 3],
];
// 从下往上画。
const ORDER = [FERRY, STREET, RAIL, 4, RAMP, 3, 2, 1, 0];

const files = new Map();

/** 取一个道路文件，把相邻两点的差还原成坐标，并记下每条线占的范围。 */
function load(url) {
  let file = files.get(url);
  if (!file) {
    file = fetch(url)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error('没有取到 ' + url))))
      .then(({ l, ...labels }) => ({
        labels,
        lines: l.map((kind) =>
          kind.map((points) => {
            const box = [Infinity, Infinity, -Infinity, -Infinity];
            for (let i = 0; i < points.length; i += 2) {
              if (i) {
                points[i] += points[i - 2];
                points[i + 1] += points[i - 1];
              }
              box[0] = Math.min(box[0], points[i]);
              box[1] = Math.min(box[1], points[i + 1]);
              box[2] = Math.max(box[2], points[i]);
              box[3] = Math.max(box[3], points[i + 1]);
            }
            return { points, box };
          })),
      }));
    file.catch(() => files.delete(url));
    files.set(url, file);
    if (files.size > KEEP) files.delete(files.keys().next().value);
  }
  return file;
}

/** 台湾的支线“2甲”英文写作 2A；还剩汉字的路牌（乡道的“北88”）英文界面不写。 */
function inEnglish([x, y, text]) {
  const plate = text.replace(/[甲乙丙丁戊己]$/, (letter) => 'ABCDEF'['甲乙丙丁戊己'.indexOf(letter)]);
  return /^[\w-]+$/.test(plate) ? [[x, y, plate]] : [];
}

/** 画一张瓦片。left、top 是它在文件里的左上角，scale 是一个单位合几个屏幕像素，placed 是用哪一级排好的字。 */
function draw(pen, { lines, labels }, { left, top, scale, zoom, placed, colors, font }) {
  const span = SIZE / scale;
  // 画面外 6 个像素以内的线也画，粗线才不会在瓦片边上缺一条。
  const near = 6 / scale;
  const paths = new Map();
  for (const kind of ORDER) {
    const width = WIDTHS[kind][zoom - FROM];
    if (!width) continue;
    const path = new Path2D();
    for (const { points, box } of lines[kind]) {
      if (box[0] > left + span + near || box[2] < left - near || box[1] > top + span + near || box[3] < top - near) continue;
      path.moveTo((points[0] - left) * scale, (points[1] - top) * scale);
      for (let i = 2; i < points.length; i += 2) path.lineTo((points[i] - left) * scale, (points[i + 1] - top) * scale);
    }
    paths.set(kind, { path, width });
  }
  const stroke = (path, color, width, dash = []) => {
    pen.strokeStyle = color;
    pen.lineWidth = width;
    pen.setLineDash(dash);
    pen.stroke(path);
  };
  pen.lineJoin = pen.lineCap = 'round';
  // 先描全部的边，再填全部的芯，路口才是通的。
  if (zoom > 10) for (const [kind, { path, width }] of paths) if (kind !== FERRY && kind !== RAIL) stroke(path, colors.edge, width + 1.4);
  for (const [kind, { path, width }] of paths) {
    if (kind === FERRY) stroke(path, colors.minor, width, [5, 4]);
    else if (kind === RAIL) stroke(path, colors.ink, width);
    else stroke(path, colors.roads[kind === RAMP ? 2 : kind], width);
  }

  pen.setLineDash([]);
  pen.textAlign = 'center';
  pen.textBaseline = 'middle';
  // n 是路牌，t、e 是中英文路名；英文界面只写有英文名的路。
  const english = getLang() === 'en';
  const plates = labels.n[placed] ?? [];
  for (const [x, y, text, turn] of [...(english ? plates.flatMap(inEnglish) : plates), ...(labels[english ? 'e' : 't'][placed] ?? [])]) {
    pen.setTransform(pen.canvas.width / SIZE, 0, 0, pen.canvas.width / SIZE, 0, 0);
    pen.translate((x - left) * scale, (y - top) * scale);
    if (turn === undefined) {
      pen.font = '600 10px ' + font;
      const half = pen.measureText(text).width / 2 + 3.5;
      pen.fillStyle = colors.ink;
      pen.beginPath();
      // iOS 15 没有 roundRect，路牌画成直角。
      pen[pen.roundRect ? 'roundRect' : 'rect'](-half, -7, half * 2, 14, 2);
      pen.fill();
      pen.fillStyle = colors.minor;
      pen.fillText(text, 0, 0.5);
      continue;
    }
    pen.font = '500 11px ' + font;
    pen.lineWidth = 3;
    pen.strokeStyle = colors.minor;
    pen.fillStyle = colors.ink;
    const angle = turn / 100;
    // 接近竖直的路，汉字一个个正着往下排；别的顺着路斜着写。再斜一点的路也这样排，字就会压着字。
    const letters = Math.abs(angle) > 1.1 && !/[a-z\d]/i.test(text) ? [...text] : [text];
    if (letters.length === 1) pen.rotate(angle);
    const at = letters.map((_, i) => (i - (letters.length - 1) / 2) * 11.5).map((along) => [along * Math.cos(angle) * Math.sign(angle), along * Math.abs(Math.sin(angle))]);
    letters.forEach((letter, i) => pen.strokeText(letter, ...at[i]));
    letters.forEach((letter, i) => pen.fillText(letter, ...at[i]));
  }
}

/** 画 (x, y) 这一格。街道只做了台海两岸、各处基地和大城市周围，别处用粗的那一套；街道的文件没取到，也先用粗的。 */
async function paint(canvas, { x, y, z }, options) {
  // 级别按 512 像素的瓦片算，比地图的级别小一。
  const level = z - 1;
  let failure;
  for (const set of Object.keys(ROADS).map(Number).reverse()) {
    const up = level - set;
    const found = up < 0 ? undefined : has(ROADS[set], x >> up, y >> up, 2 ** set);
    if (found === undefined) continue;
    // 记成 0 的格子一条路也没有，不用再找。
    if (!found) break;
    const file = await load(`/maps/roads/${set}/${x >> up}/${y >> up}.json`).catch((error) => { failure = error; });
    if (!file) continue;
    // 一个文件会切出好几张瓦片，每张各占一个任务来画；挤在一起画，手机会卡住一秒。
    await new Promise((ok) => setTimeout(ok));
    const pen = canvas.getContext('2d');
    pen.scale(canvas.width / SIZE, canvas.width / SIZE);
    const part = UNITS[set] / 2 ** up;
    // 每一套只排了三级的字；没做街道的地方放得再大，也用粗的那一套的最后一级。
    draw(pen, file, { left: (x % 2 ** up) * part, top: (y % 2 ** up) * part, scale: SIZE / part, zoom: z, placed: Math.min(z, set + 3), ...options });
    return;
  }
  if (failure) throw failure;
}

const RoadTiles = L.GridLayer.extend({
  createTile(coords, done) {
    // 按屏幕的真实像素画，线和字才清楚；再密就看不出差别了。
    const sharp = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = el('canvas', { width: SIZE * sharp, height: SIZE * sharp });
    paint(canvas, coords, this.options).then(() => done(null, canvas), (error) => done(error, canvas));
    return canvas;
  },
});

/** @param {{roads: string[], minor: string, edge: string, ink: string}} colors 由大到小的六类路，浅色，描边，路名 */
export function setupRoads(map, colors) {
  const pane = map.createPane('roads');
  // 在着色、山影和海面之上，战线、标记和地名之下。
  pane.style.zIndex = 300;
  pane.style.pointerEvents = 'none';
  const roads = new RoadTiles({ colors, font: getComputedStyle(document.body).fontFamily, pane: 'roads', tileSize: SIZE, keepBuffer: 1, minZoom: FROM, maxZoom: 15, maxNativeZoom: FROM + WIDTHS[0].length - 1, className: 'tiles-roads' });
  const update = () => {
    if (map.getContainer().dataset.basemap !== 'satellite') roads.addTo(map);
    else roads.remove();
  };
  map.on('baselayerchange', update);
  update();
  // 路名随界面语言变。redraw 不看 minZoom，远景里不能叫它。
  return { refresh: () => map.getZoom() >= FROM && roads.redraw() };
}
