// 海面深浅：越深越蓝。数据取自 NOAA ETOPO1（公有领域），经过简化，仅为示意，不可用于航行。
const L = window.L;
// 200 米以浅的三档颜色；更深的海面露出 map.css 里 #map 的背景色。
const TINTS = { 200: '#a5d2e4', 50: '#c0e1eb', 20: '#d9eef1' };

/** @returns {object} 海面着色图层，由底图切换决定是否显示 */
export function setupDepths(map) {
  // 在瓦片（z-index 200）之下：瓦片的海面是透明的，陆地正好盖住越界的部分。
  const pane = map.createPane('depths');
  pane.style.zIndex = '150';
  pane.style.pointerEvents = 'none';
  const renderer = L.svg({ pane: 'depths', padding: 0.5 });
  const layer = L.layerGroup();
  fetch('/depth-tints.json')
    .then((response) => {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    })
    .then((tints) => {
      L.geoJSON(tints, { renderer, interactive: false, smoothFactor: 1, style: ({ properties }) => ({ stroke: false, fillColor: TINTS[properties.depth], fillOpacity: 1 }) }).addTo(layer);
    })
    .catch((error) => {
      // 数据缺失时地图照常可用，只是海面没有深浅。
      console.warn('海面深浅数据加载失败：' + error.message);
    });
  return layer;
}
