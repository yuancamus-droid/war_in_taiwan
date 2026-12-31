// 地名和标绘名称：中英文随界面语言切换，并自动避开基地、事件、战线和彼此。
import { el } from './format.js';
import { getLang, t } from './i18n.js';
import { MEDIAN, SPREADS, TOWNS } from './labels-data.js';
import { SMALL_TOWNS } from './small-towns.js';

const L = window.L;
// 与 CSS 里 .map-town、.map-tag 的字号一致，用来估算文字框大小。
const TOWN_PX = 13;
const TAG_PX = 12;
// 标绘名称和海峡中线的说明只在这一级及以上显示，再远会挤成一团。
const TAG_ZOOM = 6;
const MEDIAN_ZOOM = 7;
// 中线的说明放在线的北段海面上，不压岛上的地名。
const MEDIAN_AT = [26.45, 121.45];
// 依次尝试放在地点的右、左、下、上，再试右下、右上。返回文字框左上角相对地点的偏移。
const SIDES = [
  (w, h, gap) => [gap, -h / 2],
  (w, h, gap) => [-gap - w, -h / 2],
  (w, h, gap) => [-w / 2, gap],
  (w, h, gap) => [-w / 2, -gap - h],
  (w, h, gap) => [0, gap],
  (w, h, gap) => [0, -gap - h],
];
const CENTRE = (w, h) => [-w / 2, -h / 2];
// TOWNS 里已经有的不重复写；离得远的是同名的另一个地方（广东和屏东都有潮州）。
const SMALL = SMALL_TOWNS.filter(([zh, , lat, lon]) => !TOWNS.some((town) => town[0] === zh && Math.hypot(town[2] - lat, town[3] - lon) < 0.3));
// 大字压住标记时，依次试着挪这么多像素：[沿自己的轴线, 往两侧]。挪得近的在前。
const SHIFTS = [0, 12, -12, 24, -24, 36, -36, 48, -48, 72, -72, 96, -96]
  .flatMap((along) => [0, 12, -12, 24, -24, 36, -36].map((aside) => [along, aside]))
  .sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
// 大字挪得最远时，占位的方块离原来的轴线不超过这么多像素。
const REACH = 120;
// 占领区里依次试的位置：占宽和高的几分。
const STEPS = [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8];
const isArea = (kind) => kind === 'held' || kind === 'zone';
const meet = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const clash = (rect, others) => others.some((other) => meet(rect, other));
const clashes = (rect, others) => others.filter((other) => meet(rect, other)).length;
const grow = ([x0, y0, x1, y1], by) => [x0 - by, y0 - by, x1 + by, y1 + by];

/** 点在不在多边形里：往右数穿过几条边，单数就在里面。 */
const within = (x, y, corners) =>
  corners.reduce((odd, a, i) => {
    const b = corners.at(i - 1);
    return a.y > y !== b.y > y && x < a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y) ? !odd : odd;
  }, false);

/**
 * @param {object} map Leaflet 地图
 * @param {() => {at: object, boxes: number[][], half?: number}[]} getMarkers 地图上所有标记的位置和占用的矩形（相对地点的像素）；half 是基地标记的半径
 * @param {(zoom: number) => object[]} getOverlays 现在画着的战线等标绘和该写的名称，见 overlays.js 的 drawnAt
 */
export function setupLabels(map, getMarkers, getOverlays) {
  const pane = map.createPane('labels');
  pane.style.pointerEvents = 'none';
  const layer = L.layerGroup().addTo(map);
  const ruler = document.createElement('canvas').getContext('2d');
  const touch = matchMedia('(pointer: coarse)');

  const put = (at, node, [x, y] = [0, 0], zIndexOffset = 0) =>
    L.marker(at, { zIndexOffset, pane: 'labels', interactive: false, keyboard: false, icon: L.divIcon({ className: '', iconSize: [0, 0], iconAnchor: [-x, -y], html: node }) }).addTo(layer);

  /** 元素现在盖住的矩形，换算成地图的像素坐标。 */
  function boxOf(node) {
    const frame = map.getContainer().getBoundingClientRect();
    const { min } = map.getPixelBounds();
    const { left, top, right, bottom } = node.getBoundingClientRect();
    return [left - frame.left + min.x, top - frame.top + min.y, right - frame.left + min.x, bottom - frame.top + min.y];
  }

  /** 海峡中线的说明。会露出半截或压在按钮下面时整个不写。返回占用的矩形。 */
  function drawMedian(zoom, controls, inside) {
    const node = el('span', { class: 'median-label', text: t('map.median') });
    // 墨卡托投影下角度与缩放级别无关，任取一个级别计算即可。
    const [a, b] = MEDIAN.map((point) => map.project(point, 10));
    const turn = Math.atan2(a.y - b.y, a.x - b.x);
    node.style.setProperty('--turn', turn + 'rad');
    const label = put(MEDIAN_AT, node);
    const box = boxOf(node);
    if (!inside(box) || clash(box, controls)) {
      layer.removeLayer(label);
      return [];
    }
    // 字是斜的，按一串小方块占位。11 是 map.css 里字离开线的距离。
    const { x, y } = map.project(MEDIAN_AT, zoom);
    const count = Math.ceil(node.offsetWidth / 12);
    return Array.from({ length: count + 1 }, (_, i) => {
      const along = (i / count - 0.5) * node.offsetWidth;
      const [cx, cy] = [x + Math.cos(turn) * along + Math.sin(turn) * 11, y + Math.sin(turn) * along - Math.cos(turn) * 11];
      return [cx - 7, cy - 7, cx + 7, cy + 7];
    });
  }

  /** 海域和大岛的大字，挑压住东西最少的位置。hard 是压上去就读不出字的东西。返回占用的矩形。 */
  function drawSpreads(wanted, zoom, english, avoid, hard, inside) {
    const placed = [];
    const half = english ? 9 : 13;
    // 斜体字比占位的方块宽一点，离图边再留 3 像素，免得切掉笔画。
    const whole = (box) => inside(grow(box, 3));
    for (const { zh, en, kind, keep, axis, enAxis = axis, spare, enSpare, zoom: [min, max] } of SPREADS) {
      if (kind !== wanted || zoom < min || zoom > max) continue;
      /** 沿一条轴线摆，返回压住东西最少的摆法；会剩下半截的不要，keep 级以下的“台湾”一定要写。 */
      const fit = (line) => {
        const [a, b] = line.map((point) => map.project(point, zoom));
        const length = a.distanceTo(b);
        const along = (distance) => a.add(b.subtract(a).multiplyBy(distance / length));
        // 中文逐字沿轴线排开；英文是一个斜排的整词，按一串方块近似占位，每个字母约 14 像素宽。
        const stops = english
          ? Array.from({ length: Math.ceil((en.length * 14) / 20) + 1 }, (_, i) => length / 2 - en.length * 7 + i * 20)
          : [...zh].map((_, i, all) => (i * length) / (all.length - 1));
        const side = L.point(a.y - b.y, b.x - a.x).divideBy(length);
        const at = (stop, [shift, aside]) => along(stop + shift).add(side.multiplyBy(aside));
        const boxes = (shift) => stops.map((stop) => at(stop, shift)).map(({ x, y }) => [x - half, y - half, x + half, y + half]);
        // 只跟够得着的东西比，九十多个位置都全比一遍的话，手机上会卡住。
        const { min: from, max: to } = L.bounds(stops.map((stop) => along(stop)));
        const near = (box) => meet(box, [from.x - REACH, from.y - REACH, to.x + REACH, to.y + REACH]);
        const others = [...avoid, ...placed.map((box) => grow(box, 8))].filter(near);
        const solid = hard.filter(near);
        // 伸出图边也算压住东西。
        const costs = SHIFTS.map((shift) => boxes(shift).reduce((sum, box) => sum + clashes(box, others) + 5 * clashes(box, solid) + (whole(box) ? 0 : 3), Math.hypot(...shift) / 60));
        const cost = Math.min(...costs);
        const shift = SHIFTS[costs.indexOf(cost)];
        if (!(zoom <= keep) && !boxes(shift).every((box) => whole(box) && !clash(box, solid))) return [];
        return [{ cost, boxes: boxes(shift), spots: (english ? [length / 2] : stops).map((stop) => at(stop, shift)), angle: Math.atan2(b.y - a.y, b.x - a.x) }];
      };
      const [best] = (english ? [enAxis, enSpare] : [axis, spare]).filter(Boolean).flatMap(fit).sort((a, b) => a.cost - b.cost);
      if (!best) continue;
      const { boxes, spots, angle } = best;
      placed.push(...boxes);
      spots.forEach((spot, i) => {
        const node = el('span', { class: 'map-spread ' + kind, text: english ? en : [...zh][i] });
        // 英文的轴线自右上向左下时翻转，免得字倒过来。
        if (english) node.style.setProperty('--turn', (Math.abs(angle) > Math.PI / 2 ? angle - Math.sign(angle) * Math.PI : angle) + 'rad');
        put(map.unproject(spot, zoom), node);
      });
    }
    return placed;
  }

  /** 沿线每隔几像素取一个小方块，近似战线占住的地方。放得很大时一条线有几万像素长，画面外的不要。 */
  function lineBoxes({ kind, corners }, view) {
    const half = isArea(kind) ? 2 : 6;
    const seen = grow(view, 300);
    const path = isArea(kind) ? [...corners, corners[0]] : corners;
    return path.slice(1).flatMap((to, i) => {
      const steps = Math.ceil(to.distanceTo(path[i]) / 8) || 1;
      return Array.from({ length: steps + 1 }, (_, k) => path[i].add(to.subtract(path[i]).multiplyBy(k / steps)))
        .map(({ x, y }) => [x - half, y - half, x + half, y + half])
        .filter((box) => meet(box, seen));
    });
  }

  /** 占领区的名称只写在它里面：写到旁边，会被当成没被占的那一侧。从正中往外试，太窄的区域写不下。 */
  function insideOptions({ corners }, [left, top, right, bottom], w, h) {
    const { min, max } = L.bounds(corners);
    if (w > (max.x - min.x) * 1.4) return [];
    const [x0, x1] = [Math.max(min.x, left), Math.min(max.x, right)];
    const [y0, y1] = [Math.max(min.y, top), Math.min(max.y, bottom)];
    return STEPS.flatMap((down) => STEPS.map((across) => [x0 + (x1 - x0) * across, y0 + (y1 - y0) * down]))
      .filter(([x, y]) => within(x, y, corners))
      .map(([x, y]) => [x - w / 2, y - h / 2, x + w / 2, y + h / 2]);
  }

  /** 其余的名称挨着线写，由近到远、四面都试。推进方向先试起点一端，区域先试上下边的正中，看得出是谁的。 */
  function besideOptions(kind, stops, w, h, gaps, sides) {
    if (stops.length === 0) return [];
    const spots = (kind === 'advance' ? [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1] : [0.5, 0.3, 0.7, 0.1, 0.9, 0, 1]).map((t) => stops[Math.round(t * (stops.length - 1))]);
    const options = gaps.flatMap((gap) =>
      spots.flatMap(([x0, y0, x1, y1]) =>
        sides.map((side) => side(w, h, gap)).map(([dx, dy]) => [(x0 + x1) / 2 + dx, (y0 + y1) / 2 + dy, (x0 + x1) / 2 + dx + w, (y0 + y1) / 2 + dy + h])));
    if (kind !== 'zone') return options;
    const x = (Math.min(...stops.map((stop) => stop[0])) + Math.max(...stops.map((stop) => stop[2])) - w) / 2;
    const top = Math.min(...stops.map((stop) => stop[1])) - 6 - h;
    const bottom = Math.max(...stops.map((stop) => stop[3])) + 6;
    return [[x, bottom, x + w, bottom + h], [x, top, x + w, top + h], ...options];
  }

  /** 标绘名称的小标签，挑压住东西最少的位置。标签是按钮，点开和点标绘本身一样。 */
  function drawTags(overlays, zoom, { view, inside, controls, pins, bases }) {
    ruler.font = '600 ' + TAG_PX + 'px ' + getComputedStyle(document.body).fontFamily;
    const [left, top, right, bottom] = view;
    const h = 21;
    const placed = [];
    // 战线的名称最要紧，先挑位置。
    for (const overlay of [...overlays].sort((a, b) => (b.kind === 'front') - (a.kind === 'front'))) {
      const { key, kind, name, title, short, color, boxes, corners, open, opened } = overlay;
      const stops = boxes.filter((box) => meet(box, view));
      // 画面里一点都看不到的不写，免得名称落到别的东西旁边；画面整个在区域里面的要写。
      if (stops.length === 0 && !(isArea(kind) && within((left + right) / 2, (top + bottom) / 2, corners))) continue;
      const others = overlays.filter((other) => other !== overlay);
      const near = others.flatMap((other) => other.boxes.map((box) => grow(box, 6)));
      const held = others.filter((other) => other.kind === 'held');
      const costOf = (rect, gap) => {
        const [x, y] = [(rect[0] + rect[2]) / 2, (rect[1] + rect[3]) / 2];
        // 战线由一串方块拼成，压上一点就会算好几次，所以只看压没压到。写进别的占领区里，会被当成它的名称。
        const foreign = clash(rect, near) || held.some((other) => within(x, y, other.corners));
        return (inside(rect) && !clash(rect, controls) ? 0 : 40) + 20 * [pins, placed].filter((list) => clash(grow(rect, gap), list)).length + (foreign ? 10 : 0) + (kind !== 'held' && clash(rect, boxes) ? 5 : 0) + clashes(rect, bases);
      };
      for (const text of [title, short]) {
        if (!text) continue;
        const w = ruler.measureText(text).width + 14;
        // 不贴着图钉写，免得被当成图钉的说明。光一个“AI”离远了看不出说的是谁，只在近处找，可以离图钉近些；
        // 触屏上图钉能点的范围往外多出十几像素（feed.css），要让开，不然点标签会点到图钉。
        const full = text === title;
        const room = full ? 10 : touch.matches ? 14 : 2;
        const options = kind === 'held' ? insideOptions(overlay, view, w, h) : [];
        if (kind !== 'held' || !full) options.push(...besideOptions(kind, stops, w, h, full ? [12, 19, 26, 34, 42, 56] : [6, 12, 26], full ? SIDES.slice(0, 4) : SIDES));
        const cost = options.map((rect) => costOf(rect, room));
        const least = Math.min(...cost);
        // 都不能压住图钉和别的名称，也不能被按钮和图边切掉；战线和占领区可以碰到别的标绘，其余的不行。
        if (least >= (kind === 'front' || kind === 'held' ? 20 : 10)) continue;
        const best = options[cost.indexOf(least)];
        placed.push(best);
        // 自己的弹窗开着时先藏起来：弹窗会带着地图平移，重排后的标签可能正好露半截在弹窗底下。
        const tag = el('button', { class: 'map-tag', type: 'button', text, title: name, 'aria-label': name, dataset: { key }, style: 'color: ' + color + (opened ? '; opacity: 0' : '') });
        tag.addEventListener('click', (event) => {
          // 不让地图也收到这次点击，否则它会把刚打开的弹窗关掉。
          event.stopPropagation();
          // 从标签上开始拖地图，松手时浏览器也会发一次点击；键盘触发的 detail 是 0。
          if (event.detail === 0 || !map.dragging.moved()) open(map.unproject([(best[0] + best[2]) / 2, best[1]], zoom));
        });
        put(map.unproject([best[0], best[1]], zoom), tag, [0, 0], 5000);
        break;
      }
    }
    return placed;
  }

  /** 地名。taken 是不能压住的位置，写上的名字也记进去。 */
  function drawTowns(zoom, english, markers, taken, { view, inside }) {
    ruler.font = '500 ' + TOWN_PX + 'px ' + getComputedStyle(document.body).fontFamily;
    // 只写画面附近的：城市四周各多备一屏，拖动时露出来就有名字；小城镇有几百个，少备一些。
    const near = (screens) => {
      const around = map.getBounds().pad(screens);
      return ([, , lat, lon]) => around.contains([lat, lon]);
    };
    const shown = [
      // 只在远景出现的是整个岛的名字，不是一个点。
      ...TOWNS.filter(([, , , , from, to = 99]) => zoom >= from && zoom <= to).filter(near(1)).map((town) => ({ town, dotted: town.length < 6 })),
      // 小城镇的坐标只是大致的，所以不画圆点，名字居中写在那里。
      ...SMALL.filter(([, , , , from]) => zoom >= from).filter(near(0.3)).map((town) => ({ town, dotted: false })),
    ];
    const hostOf = (at) => markers.find((marker) => Math.hypot(marker.x - at.x, marker.y - at.y) < marker.half + 3);
    // 先写的名字尽量别压住后画的圆点。
    const dots = shown.filter(({ dotted }) => dotted).map(({ town: [, , lat, lon] }) => map.project([lat, lon], zoom)).filter((at) => !hostOf(at)).map(({ x, y }) => [x - 3, y - 3, x + 3, y + 3]);
    for (const { town: [zh, en, lat, lon], dotted } of shown) {
      const name = english ? en : zh;
      const at = map.project([lat, lon], zoom);
      const w = ruler.measureText(name).width + 2;
      const h = TOWN_PX + 3;
      // 地点上正好有标记时不画小圆点，文字从标记边缘让开。
      const host = hostOf(at);
      const gap = host ? host.half + 4 + Math.hypot(host.x - at.x, host.y - at.y) : 6;
      const { x: px, y: py } = host ?? at;
      const seen = inside([px, py, px, py]);
      const spots = (host || dotted ? SIDES : [CENTRE, ...SIDES]).map((side) => side(w, h, gap))
        .map(([x, y]) => ({ x, y, rect: [at.x + x, at.y + y, at.x + x + w, at.y + y + h] }))
        // 地点在图里，名字也要整个在图里；地点在图外，名字就不能露进来。图外的照画，拖动地图时露出来是完整的。
        .filter(({ rect }) => !clash(rect, taken) && (seen ? inside(rect) : !meet(rect, view)));
      const best = spots.find(({ rect }) => !clash(rect, dots)) ?? spots[0];
      // 四个方向都没有空位就不标，放大后自然会出现。
      if (!best) continue;
      taken.push(best.rect);
      if (!host && dotted) {
        taken.push([at.x - 3, at.y - 3, at.x + 3, at.y + 3]);
        put([lat, lon], el('i', { class: 'map-town-dot' }));
      }
      put([lat, lon], el('span', { class: 'map-town', text: name }), [best.x, best.y]);
    }
  }

  function layout() {
    // 重排会重建标签，键盘焦点要还给同一个；它没有位置了就交给地图。
    const focused = pane.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    layer.clearLayers();
    const zoom = map.getZoom();
    const english = getLang() === 'en';
    const markers = getMarkers().map(({ at, boxes, half }) => {
      const { x, y } = map.project(at, zoom);
      return { x, y, half, rects: boxes.map(([x0, y0, x1, y1]) => [x + x0, y + y0, x + x1, y + y1]) };
    });
    const bases = markers.filter(({ half }) => half);
    const pins = markers.filter(({ half }) => !half);
    const rects = (list) => list.flatMap((marker) => marker.rects);
    const { min, max } = map.getPixelBounds();
    const view = [min.x, min.y, max.x, max.y];
    const inside = (rect) => rect[0] >= min.x && rect[1] >= min.y && rect[2] <= max.x && rect[3] <= max.y;
    const overlays = getOverlays(zoom).map((overlay) => {
      const corners = overlay.points.map((point) => map.project(point, zoom));
      return { ...overlay, corners, boxes: lineBoxes({ ...overlay, corners }, view) };
    });
    const lines = overlays.flatMap(({ boxes }) => boxes);
    // 地图四角的按钮、比例尺和手机上的图例按钮。
    const controls = [...map.getContainer().parentElement.querySelectorAll('.leaflet-control, .view-buttons, .legend')].map((node) => grow(boxOf(node), 6));
    const median = zoom >= MEDIAN_ZOOM ? drawMedian(zoom, controls, inside) : [];
    // 标绘名称给大城市的地名留出位置。
    const cities = TOWNS.filter(([, , , , from, to]) => from <= 5 && !to).map(([, , lat, lon]) => map.project([lat, lon], zoom)).map(({ x, y }) => [x - 18, y - 4, x + 18, y + 24]);
    const tags = zoom < TAG_ZOOM ? [] : drawTags(overlays, zoom, { view, inside, controls, pins: rects(pins), bases: [...rects(bases), ...cities] });
    const hard = [...rects(pins), ...tags, ...controls, ...median];
    const taken = [...lines, ...rects(bases), ...hard];
    // 中文大字四周留空，免得和城市名连着读成“台中台”。
    taken.push(...drawSpreads('land', zoom, english, [...rects(bases), ...lines], hard, inside).map((box) => (english ? box : grow(box, 8))));
    drawTowns(zoom, english, bases, taken, { view, inside });
    // 海名最后放：它们能沿着自己的轴线挪，给别的让路。除了战线什么都不能压，放不下就不写。
    drawSpreads('water', zoom, english, taken, taken.slice(lines.length), inside);
    if (focused) (pane.querySelector(`[data-key="${CSS.escape(focused)}"]`) ?? map.getContainer()).focus({ preventScroll: true });
  }

  // 打开页面时好几处会接连要求重排，合成一次；拖完地图也先让画面停稳，趁空闲再排。Safari 没有 requestIdleCallback。
  const whenIdle = window.requestIdleCallback ?? ((run) => setTimeout(run, 30));
  let waiting = false;
  // 手指正按着标签时不重排：节点一撤，后面的触摸就传不到地图，拖动会卡住。松手后再补。
  let held = false;
  let late = false;
  pane.addEventListener('touchstart', () => { held = true; }, { passive: true });
  for (const type of ['touchend', 'touchcancel']) {
    pane.addEventListener(type, () => {
      held = false;
      if (late) refresh();
    });
  }
  function refresh() {
    if (waiting) return;
    waiting = true;
    whenIdle(() => {
      waiting = false;
      late = held;
      if (!held) layout();
    }, { timeout: 200 });
  }
  // 缩放、拖动和改变窗口大小之后都会触发。
  map.on('moveend', refresh);
  map.on('popupopen popupclose', refresh);
  return { refresh };
}
