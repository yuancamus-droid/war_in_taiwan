// 道路：放大后画在非卫星的底图上。图源的道路层是给卫星照片配的（橙色路、黑底浅字），这里逐像素换成本站的颜色。
import { canRead, CREDIT, EsriTiles } from './tiles.js';

// 从这一级开始画；更远处只看得到一团线，还会和战线抢眼。
const FROM = 9;
const mix = (a, b, share) => a.map((value, i) => value + (b[i] - value) * share);

/** @param {{main: number[], minor: number[], ink: number[], paper: number[]}} colors 干道、小路、路名、路名底色 */
function recolor({ main, minor, ink, paper }) {
  const second = mix(main, minor, 0.5);
  return (data) => {
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      // 绿红比：干道和次干道在 0.8 以下，小路约 0.93；路名、路牌、铁路也在 0.85 以上，但没有小路那么亮黄。
      const ratio = r ? g / r : 1;
      const lettering = ratio > 0.85 && (r < 236 || r - b < 24);
      const color = lettering ? mix(paper, ink, Math.min(1, r / 216)) : mix(paper, r < 236 ? main : ratio < 0.85 ? second : minor, Math.min(1, r / 176));
      [data[i], data[i + 1], data[i + 2]] = color;
    }
  };
}

/** 路名印在图里，所以高分屏也不取大一级的图，免得字缩成一半大。 */
export function setupRoads(map, colors) {
  const pane = map.createPane('roads');
  // 在着色、山影和海面之上，战线、标记和地名之下。
  pane.style.zIndex = 300;
  pane.style.pointerEvents = 'none';
  const roads = new EsriTiles({ path: 'Reference/World_Transportation', floor: 11, paint: canRead && recolor(colors), pane: 'roads', maxZoom: 17, className: 'tiles-roads', attribution: CREDIT.roads });
  // 看不见道路时整层撤掉，署名也跟着缩短。
  const update = () => {
    if (map.getZoom() >= FROM && map.getContainer().dataset.basemap !== 'satellite') roads.addTo(map);
    else roads.remove();
  };
  map.on('zoomend baselayerchange', update);
  update();
}
