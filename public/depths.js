// 海面深浅：越深越蓝。数据取自 NOAA ETOPO1（公有领域），经过简化，仅为示意，不可用于航行。
// 其中深度记成 0 的“内陆”由 © OpenStreetMap contributors 的岸线推算，按 ODbL 1.0（https://opendatacommons.org/licenses/odbl/1-0/）提供。
const L = window.L;
// 200 米以浅的三档颜色；更深的海面露出 map.css 里 #map 的背景色。0 是内陆，垫在江河湖泊下面，用浅水的颜色会看不清。
const TINTS = { 200: '#a5d2e4', 50: '#c0e1eb', 20: '#d9eef1', 0: '#7ab6d4' };

/** @returns {object} 海面着色图层，由底图切换决定是否显示 */
export function setupDepths(map) {
  // 在瓦片（z-index 200）之下：瓦片的海面是透明的，陆地正好盖住越界的部分。内陆那一块放在势力色带（160）上面，江面才不会透出两岸的色带。
  const layer = L.layerGroup();
  for (const [name, order] of [['depths', 150], ['inland', 170]]) Object.assign(map.createPane(name).style, { zIndex: order, pointerEvents: 'none' });
  fetch('/depth-tints.json')
    .then((response) => {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    })
    .then((tints) => {
      for (const name of ['depths', 'inland']) {
        L.geoJSON(tints, {
          renderer: L.svg({ pane: name, padding: 0.5 }),
          filter: ({ properties: { depth } }) => (depth === 0) === (name === 'inland'),
          interactive: false,
          smoothFactor: 1,
          style: ({ properties: { depth } }) => ({ stroke: false, fillColor: TINTS[depth], fillOpacity: 1 }),
        }).addTo(layer);
      }
    })
    .catch((error) => {
      // 数据缺失时地图照常可用，只是海面没有深浅。
      console.warn('海面深浅数据加载失败：' + error.message);
    });
  return layer;
}
