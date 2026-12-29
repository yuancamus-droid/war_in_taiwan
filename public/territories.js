// 势力范围着色：按实际控制方给陆地叠一层半透明的阵营颜色，始终显示。
// 数据由 scripts/build-territories.mjs 从 Natural Earth 生成，边界经过简化，仅为示意。
import { FACTION_COLORS } from './constants.js';

const L = window.L;

/** @param {object} map Leaflet 地图 */
export function setupTerritories(map) {
  // 放在底图之上、地名标注和所有标记之下，并且不拦截鼠标。
  const pane = map.createPane('territories');
  pane.style.zIndex = '250';
  pane.style.pointerEvents = 'none';

  fetch('/territories.json')
    .then((response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    })
    .then((data) => {
      L.geoJSON(data, {
        pane: 'territories',
        interactive: false,
        smoothFactor: 1.5,
        style: (feature) => {
          const color = FACTION_COLORS[feature.properties.faction];
          return { color, weight: 1, opacity: 0.6, fillColor: color, fillOpacity: 0.3 };
        },
      }).addTo(map);
    })
    .catch((error) => {
      // 着色数据缺失时地图照常可用，只是陆地不着色。
      console.warn(`territories.json 加载失败：${error.message}`);
    });
}
