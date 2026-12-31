// 态势标绘图层：战线、推进方向和区域。来自手工维护的 config/overlays.json 和 AI 推断，两种都未经核实。
import { LINE_COLORS, NEUTRAL_COLOR } from './constants.js';
import { el, localTime, relativeTime } from './format.js';
import { getLang, localized, t } from './i18n.js';
import { arrowMark } from './symbols.js';

const L = window.L;
const CASING = '#ffffff';
// AI 越没把握，画得越淡、越断续，但不能淡到看不清。推进方向本来就是虚线；占领区的浓淡在 territories.js。
const LOOKS = {
  high: { opacity: 1, front: null, advance: '13 6', zone: null },
  medium: { opacity: 0.78, front: '26 13', advance: '13 6', zone: '12 5' },
  low: { opacity: 0.56, front: '5 14', advance: '6 9', zone: '2 6' },
};

function titleOf(overlay) {
  const name = localized(overlay.name, overlay.nameEn) || t(`overlay.${overlay.kind}`);
  return overlay.origin === 'ai' ? t('overlay.aiName', { name }) : name;
}

function popup(overlay, now) {
  const asOf = overlay.asOf
    ? t('overlay.asOf', { time: localTime(overlay.asOf), ago: relativeTime(overlay.asOf, now) })
    : t('overlay.noTime');
  const note = localized(overlay.note, overlay.noteEn);
  const hasSource = overlay.source || overlay.sourceUrl;
  const isAi = overlay.origin === 'ai';
  const evidence = overlay.evidence ?? [];
  return el('div', { class: 'popup' }, [
    el('h3', { text: titleOf(overlay) }),
    el('p', {
      class: 'popup-sub',
      text: [isAi ? t('overlay.aiTag') : null, t(`overlay.${overlay.kind}`), overlay.faction ? t(`faction.${overlay.faction}`) : null]
        .filter(Boolean)
        .join(t('list.comma')),
    }),
    // 战线很快就会过时，所以标绘所反映的时间放在显眼的位置。
    el('p', { class: 'popup-asof', text: asOf }),
    note ? el('p', { class: 'popup-note', text: note }) : null,
    hasSource
      ? el('p', { class: 'popup-sub' }, [
          t('overlay.source'),
          overlay.sourceUrl ? el('a', { href: overlay.sourceUrl, text: overlay.source || overlay.sourceUrl }) : overlay.source,
        ])
      : null,
    isAi ? el('p', { class: 'popup-sub', text: t('overlay.confidence', { level: t(`conf.${overlay.confidence}`) }) }) : null,
    // AI 标绘必须能追溯到具体报道，读者可以自己判断依据是否充分。
    evidence.length > 0 ? el('p', { class: 'popup-sub', text: t('overlay.evidence') }) : null,
    evidence.length > 0
      ? el('ul', {}, evidence.map((item) => el('li', {}, [el('a', { href: item.link, text: item.title }), el('span', { text: item.publisher })])))
      : null,
    el('p', { class: 'popup-sub popup-caveat', text: t(isAi ? 'overlay.ai' : 'overlay.manual') }),
  ]);
}

/** 推进方向末端的箭头：按最后一段线在屏幕上的方向旋转。 */
function arrowHead(map, points, color, opacity) {
  const [from, to] = points.slice(-2);
  // 墨卡托投影下角度与缩放级别无关，任取一个级别计算即可。
  const a = map.project(from, 10);
  const b = map.project(to, 10);
  const head = arrowMark((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI);
  head.style.color = color;
  head.style.opacity = opacity;
  return L.marker(to, { pane: 'fronts', icon: L.divIcon({ className: '', iconSize: [0, 0], html: head }), interactive: false, keyboard: false });
}

/**
 * @param {object} map Leaflet 地图
 * @param {() => number} getNow 返回按服务器时钟校正过的当前时间
 * @returns {{render: Function, drawn: Function}} drawn 见 drawnAt
 */
export function createOverlayLayer(map, getNow) {
  const layer = L.layerGroup().addTo(map);
  // 战线和推进方向画在基地标记之上、事件标记之下（各层的顺序见 map.css）。
  map.createPane('fronts').style.pointerEvents = 'none';
  map.createPane('hits');
  let signature = '';
  let drawn = [];
  // 每个标绘绑着弹窗的那个透明图形。
  const hits = new Map();

  /**
   * @param {object[]} overlays
   * @param {Set<string>} enabledKinds
   * @returns {boolean} 是否重画了
   */
  function render(overlays, enabledKinds) {
    // 数据、筛选和语言都没变时不重建，免得每次轮询都把用户打开的弹窗关掉。
    const next = JSON.stringify([overlays, [...enabledKinds].sort(), getLang()]);
    if (next === signature) return false;
    signature = next;
    layer.clearLayers();
    hits.clear();
    drawn = overlays.filter((overlay) => enabledKinds.has(overlay.kind));

    for (const overlay of drawn) {
      const { points, kind } = overlay;
      const color = LINE_COLORS[overlay.faction] ?? NEUTRAL_COLOR;
      const { opacity, [kind]: dashArray } = LOOKS[overlay.origin === 'ai' ? overlay.confidence : 'high'] ?? LOOKS.low;
      const line = (style) => L.polyline(points, { pane: 'fronts', interactive: false, ...style }).addTo(layer);
      // 占领区的颜色由 territories.js 按岸线裁着画。
      if (kind === 'held') continue;
      if (kind === 'zone') {
        L.polygon(points, { color: CASING, weight: 4, opacity: 0.8, fill: false, interactive: false }).addTo(layer);
        L.polygon(points, { color, opacity, weight: 1.8, dashArray, fillColor: color, fillOpacity: 0.12, interactive: false }).addTo(layer);
      } else {
        const front = kind === 'front';
        line({ className: 'line-casing', color: CASING, weight: front ? 12 : 10, opacity: 0.95, lineCap: front ? 'round' : 'butt' });
        if (front) line({ className: 'line-core', color, opacity, weight: 7, dashArray });
        else {
          line({ className: 'line-core', color, opacity, weight: 5, dashArray, lineCap: 'butt' });
          arrowHead(map, points, color, opacity).addTo(layer);
        }
      }
    }
    // 看不见的宽线和面负责点击，垫在基地之下：手指也点得中，线边和占领区里的基地也还点得到。
    // 从下往上依次是：区域的里面、战线、占领区、区域的边、推进方向。占领区很小，边上又是战线，点在里面就算点它；大区域不会挡住里面的东西。
    for (const [kind, fill] of [['zone', true], ['front', false], ['held', true], ['zone', false], ['advance', false]]) {
      for (const overlay of drawn) {
        if (overlay.kind !== kind) continue;
        const shape = (fill || kind === 'zone' ? L.polygon : L.polyline)(overlay.points, { pane: 'hits', weight: 22, opacity: 0, fillOpacity: 0, stroke: !fill, fill });
        hits.set(overlay, shape.bindPopup(() => popup(overlay, getNow())).bindTooltip(titleOf(overlay), { sticky: true, className: 'overlay-tip' }).addTo(layer));
      }
    }
    return true;
  }

  /**
   * 现在画着的标绘和该写的名称。战线总写全名，其余放大到 8 级才写；写不下全名时，AI 推断的至少留一个“AI”。
   * 紧挨着战线的占领区，8 级以前由战线的名称代表；一个手工标绘、一个 AI 推断时不能代表。
   * @returns {{key: string, kind: string, points: number[][], color: string, name: string, title: string, short: string, opened: boolean, open: (at: object) => void}[]}
   *          name 是完整名称；title 是该写的名称，写不下时用 short，空的不写；opened 是说明正开着；open 在给定的位置打开说明
   */
  function drawnAt(zoom) {
    return drawn.map((overlay, i) => {
      const { kind, points, origin, faction } = overlay;
      const led = kind === 'held' && zoom < 8 && drawn.some((front) => front.kind === 'front' && front.origin === origin && front.points.some((a) => points.some((b) => map.distance(a, b) < 15000)));
      const full = zoom >= 8 || kind === 'front' || (kind === 'held' && !led);
      const name = titleOf(overlay);
      const hit = hits.get(overlay);
      // 手工写的 id 可能重复，所以带上序号。
      return { key: i + ' ' + overlay.id, kind, points, color: LINE_COLORS[faction] ?? NEUTRAL_COLOR, name, title: full ? name : '', short: origin === 'ai' && !led ? 'AI' : '', opened: hit.isPopupOpen(), open: (at) => hit.openPopup(at) };
    });
  }

  return { render, drawn: drawnAt };
}
