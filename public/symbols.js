// 地图符号。地图、图例和事件列表共用同一套，看懂一处就看懂全部。
import { svg } from './format.js';

// 交火：十二角爆炸星形。
const BURST = Array.from({ length: 24 }, (_, i) => {
  const radius = i % 2 ? 10.8 : 15.6;
  const angle = (i * Math.PI) / 12 - Math.PI / 2;
  return `${(16 + radius * Math.cos(angle)).toFixed(2)},${(16 + radius * Math.sin(angle)).toFixed(2)}`;
}).join(' ');

/** 事件符号：空心圆是部署或背景，实心圆是军事活动，星形是交火。 */
export function eventMark(severity) {
  const shape = severity === 3 ? svg('polygon', { points: BURST }) : svg('circle', { cx: 16, cy: 16, r: severity === 2 ? 12.5 : 11.5 });
  return svg('svg', { class: 'event-mark', viewBox: '0 0 32 32', 'data-sev': severity, 'aria-hidden': 'true' }, [shape]);
}

/**
 * 地图上的事件图钉：主体抬离地点，只用尖角指着它，不盖住地点上的基地和战线。
 * @returns {{node: SVGElement, width: number, height: number}} 尖角的末端在底边中点
 */
export function eventPin(severity, count, fresh) {
  const label = count > 99 ? '99+' : String(count);
  const combat = severity === 3;
  const width = combat ? 30 : 16 + label.length * 6;
  const height = combat ? 32 : 26;
  const x = width / 2;
  const shapes = () => [
    svg('path', { class: 'pin-tip', d: `M${x - 4} ${height - 11}H${x + 4}L${x} ${height - 1}Z` }),
    combat
      ? svg('polygon', { points: BURST, transform: `translate(${x - 13.4} 0.2) scale(0.84)` })
      : svg('rect', { class: 'pin-head', x: 2, y: 2, width: width - 4, height: 17, rx: 8.5 }),
  ];
  const node = svg('svg', { class: 'event-pin', viewBox: `0 0 ${width} ${height}`, 'data-sev': severity, 'aria-hidden': 'true' }, [
    // 先垫一层白边，压在山地、海面和卫星影像上都分得开。
    svg('g', { class: 'pin-halo' }, shapes()),
    svg('g', { class: 'pin-body' }, shapes()),
    svg('text', { x, y: combat ? 14 : 10.9, 'text-anchor': 'middle', 'dominant-baseline': 'central' }, [label]),
    ...(fresh ? [svg('circle', { class: 'pin-fresh', cx: width - 2, cy: 3, r: 3.5 })] : []),
  ]);
  return { node, width, height };
}

const UNIT_SHAPES = {
  naval: { d: 'M8 5v9M5.2 6.8h5.6M2.7 9.6C3.2 12.4 5.4 14 8 14s4.8-1.6 5.3-4.4M8 5a1.6 1.6 0 1 0 0-3.2A1.6 1.6 0 0 0 8 5Z', line: true },
  air: { d: 'M8 1.2C8.7 1.2 9 2.1 9 3.2V6.2L14.4 9.7V11.2L9 9.6L8.7 12.8L10.5 14.1V15.1L8 14.4L5.5 15.1V14.1L7.3 12.8L7 9.6L1.6 11.2V9.7L7 6.2V3.2C7 2.1 7.3 1.2 8 1.2Z' },
  ground: { d: 'M2.5 4.3h11v7.4h-11ZL13.5 11.7M13.5 4.3L2.5 11.7', line: true },
  hq: { d: 'M4 1.5H5.4V3H13L11 5.5L13 8H5.4V14.5H4Z' },
  missile: { d: 'M8 1C9.5 2.6 10 4.5 10 6.5V10.5L12 12.7V14.5H4V12.7L6 10.5V6.5C6 4.5 6.5 2.6 8 1Z' },
};

/** 单位类型符号：锚、飞机、军标矩形、旗、导弹。颜色取自所在元素的文字颜色。 */
export function unitMark(type) {
  const { d, line } = UNIT_SHAPES[type];
  const paint = line ? { fill: 'none', stroke: 'currentColor', 'stroke-width': 1.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } : { fill: 'currentColor' };
  return svg('svg', { class: 'unit-mark', viewBox: '0 0 16 16', 'aria-hidden': 'true' }, [svg('path', { d, ...paint })]);
}

// 推进方向的箭头：朝右，尖端略超出原点，盖住线的末端。
const ARROW = 'M9 0L-15 -9.5L-10 0L-15 9.5Z';

/** 地图上的箭头，箭头落在所在元素的原点上，颜色取自文字颜色。@param {number} degrees 顺时针转过的角度，0 为正东 */
export const arrowMark = (degrees) =>
  svg('svg', { class: 'overlay-arrow', width: 1, height: 1, 'aria-hidden': 'true' }, [svg('path', { d: ARROW, transform: `rotate(${degrees})` })]);

const line = (attributes) => svg('path', { d: 'M1 8H29', stroke: 'currentColor', fill: 'none', ...attributes });
// 图例里线、面和注记的样例，画法与地图上一致；战线等的颜色在地图上随所属方变化。
const SAMPLES = {
  front: () => [line({ stroke: '#fff', 'stroke-width': 11, 'stroke-linecap': 'round' }), line({ d: 'M4 8H26', 'stroke-width': 6, 'stroke-linecap': 'round' })],
  advance: () => [line({ d: 'M1 8H14', 'stroke-width': 4.5, 'stroke-dasharray': '6 3' }), svg('path', { d: ARROW, fill: 'currentColor', transform: 'translate(23 8) scale(0.72)' })],
  held: () => [svg('rect', { x: 2, y: 1.5, width: 26, height: 13, fill: 'currentColor', 'fill-opacity': 0.5 })],
  zone: () => [svg('rect', { x: 2.5, y: 2, width: 25, height: 12, fill: 'currentColor', 'fill-opacity': 0.12, stroke: 'currentColor', 'stroke-width': 1.5 })],
  area: () => [svg('circle', { cx: 15, cy: 8, r: 7, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.2, 'stroke-dasharray': '3.4 2.1' })],
  median: () => [line({ 'stroke-width': 1.3, 'stroke-dasharray': '10 4 2 4' })],
  fresh: () => [svg('circle', { cx: 13.5, cy: 9.5, r: 6, fill: 'currentColor' }), svg('circle', { class: 'fresh-dot', cx: 19.5, cy: 3.8, r: 3.4, fill: 'currentColor', 'stroke-width': 1.6 })],
};
export function sampleMark(kind) {
  const round = kind === 'area' || kind === 'fresh';
  return svg('svg', { class: 'sample', viewBox: round ? '7 0 16 16' : '0 0 30 16', 'data-kind': kind, 'aria-hidden': 'true' }, SAMPLES[kind]());
}
