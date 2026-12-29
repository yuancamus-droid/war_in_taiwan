// 态势标绘图层：战线、推进方向和区域。数据来自手工维护的 config/overlays.json，不是自动生成的。
import { FACTION_COLORS, NEUTRAL_COLOR } from './constants.js';
import { el, localTime, relativeTime } from './format.js';
import { getLang, localized, t } from './i18n.js';

const L = window.L;

const titleOf = (overlay) => `${overlay.origin === 'ai' ? 'AI · ' : ''}${localized(overlay.name, overlay.nameEn) || t(`overlay.${overlay.kind}`)}`;
// AI 标绘按可信度调整不透明度，低可信度的画得更淡。
const OPACITY = { low: 0.5, medium: 0.75, high: 1 };

function popup(overlay, now) {
  const asOf = overlay.asOf
    ? t('overlay.asOf', { time: `${localTime(overlay.asOf)} · ${relativeTime(overlay.asOf, now)}` })
    : t('overlay.noTime');
  const note = localized(overlay.note, overlay.noteEn);
  const hasSource = overlay.source || overlay.sourceUrl;
  const isAi = overlay.origin === 'ai';
  const evidence = overlay.evidence ?? [];
  return el('div', { class: 'popup' }, [
    el('h3', { text: titleOf(overlay) }),
    el('div', {
      class: 'popup-sub',
      text: [isAi ? t('overlay.aiTag') : null, t(`overlay.${overlay.kind}`), overlay.faction ? t(`faction.${overlay.faction}`) : null]
        .filter(Boolean)
        .join(' · '),
    }),
    // 战线很快就会过时，所以标绘所反映的时间放在显眼的位置。
    el('div', { class: 'popup-asof', text: asOf }),
    note ? el('p', { class: 'popup-note', text: note }) : null,
    hasSource
      ? el('div', { class: 'popup-sub' }, [
          t('overlay.source'),
          overlay.sourceUrl ? el('a', { href: overlay.sourceUrl, text: overlay.source || overlay.sourceUrl }) : overlay.source,
        ])
      : null,
    isAi ? el('div', { class: 'popup-sub', text: t('overlay.confidence', { level: t(`conf.${overlay.confidence}`) }) }) : null,
    // AI 标绘必须能追溯到具体报道，读者可以自己判断依据是否充分。
    evidence.length > 0 ? el('div', { class: 'popup-sub', text: t('overlay.evidence') }) : null,
    evidence.length > 0
      ? el('ul', {}, evidence.map((item) => el('li', {}, [el('a', { href: item.link, text: item.title }), el('span', { text: item.publisher })])))
      : null,
    el('div', { class: 'popup-sub popup-caveat', text: t(isAi ? 'overlay.ai' : 'overlay.manual') }),
  ]);
}

/** 推进方向末端的箭头：按最后一段线在屏幕上的方向旋转。 */
function arrowHead(map, points, color) {
  const [from, to] = points.slice(-2);
  // 墨卡托投影下角度与缩放级别无关，任取一个级别计算即可。
  const a = map.project(from, 10);
  const b = map.project(to, 10);
  const head = el('div', { class: 'overlay-arrow' });
  head.style.setProperty('--side', color);
  head.style.transform = `rotate(${Math.atan2(b.y - a.y, b.x - a.x)}rad)`;
  return L.marker(to, {
    icon: L.divIcon({ className: '', iconSize: [16, 16], iconAnchor: [8, 8], html: head }),
    interactive: false,
    keyboard: false,
    zIndexOffset: -2000,
  });
}

/**
 * @param {object} map Leaflet 地图
 * @param {() => number} getNow 返回按服务器时钟校正过的当前时间
 * @param {object} popupOptions 弹窗选项（含避开地图按钮的留白）
 */
export function createOverlayLayer(map, getNow, popupOptions) {
  const layer = L.layerGroup().addTo(map);
  let signature = '';

  /**
   * @param {object[]} overlays
   * @param {Set<string>} enabledKinds
   */
  function render(overlays, enabledKinds) {
    // 数据、筛选和语言都没变时不重建，免得每次轮询都把用户打开的弹窗关掉。
    const next = JSON.stringify([overlays, [...enabledKinds].sort(), getLang()]);
    if (next === signature) return;
    signature = next;
    layer.clearLayers();

    for (const overlay of overlays) {
      if (!enabledKinds.has(overlay.kind)) continue;
      const color = FACTION_COLORS[overlay.faction] ?? NEUTRAL_COLOR;
      const opacity = overlay.origin === 'ai' ? OPACITY[overlay.confidence] ?? OPACITY.low : 1;
      let shape;
      if (overlay.kind === 'zone') {
        shape = L.polygon(overlay.points, { color, opacity, weight: 1.5, dashArray: '6 6', fillColor: color, fillOpacity: 0.12 * opacity });
      } else if (overlay.kind === 'front') {
        // 深色描边垫在下面，让战线在陆地和海面上都看得清。
        L.polyline(overlay.points, { color: '#05080f', weight: 7, opacity: 0.9 * opacity, interactive: false }).addTo(layer);
        shape = L.polyline(overlay.points, { color, opacity, weight: 3.5, lineJoin: 'round' });
      } else {
        shape = L.polyline(overlay.points, { color, opacity, weight: 2.5, dashArray: '8 7' });
        arrowHead(map, overlay.points, color).addTo(layer);
      }
      shape
        .bindPopup(() => popup(overlay, getNow()), popupOptions)
        .bindTooltip(titleOf(overlay), { sticky: true, className: 'overlay-tip' })
        .addTo(layer);
    }
  }

  return { render };
}
