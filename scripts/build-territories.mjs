// 生成 public/territories.json：从 Natural Earth 1:10m 国家边界里取出相关各方的陆地轮廓，简化后供地图着色用。
// 用法：npm run build-territories   （需要能访问 raw.githubusercontent.com，下载约 25 MB）
// Natural Earth 按实际控制范围划界；这里只用于示意，不代表对主权归属的立场。
import { writeFile } from 'node:fs/promises';

const SOURCE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_0_countries.geojson';
const FACTION_BY_CODE = { CHN: 'pla', HKG: 'pla', MAC: 'pla', TWN: 'roc', JPN: 'jp', KOR: 'kr', PHL: 'ph', AUS: 'au', USA: 'us', GUM: 'us', MNP: 'us' };
// 简化容差约 440 米；外接矩形对角线小于约 900 米的小岛礁直接略去。
const TOLERANCE = 0.004;
const MIN_SIZE = 0.008;

/** Douglas-Peucker 折线简化（非递归）。 */
function simplify(ring) {
  const keep = new Uint8Array(ring.length);
  keep[0] = 1;
  keep[ring.length - 1] = 1;
  const stack = [[0, ring.length - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop();
    const [ax, ay] = ring[a];
    const dx = ring[b][0] - ax;
    const dy = ring[b][1] - ay;
    const length = dx * dx + dy * dy;
    let worst = 0;
    let index = -1;
    for (let i = a + 1; i < b; i += 1) {
      const px = ring[i][0] - ax;
      const py = ring[i][1] - ay;
      const t = length === 0 ? 0 : Math.max(0, Math.min(1, (px * dx + py * dy) / length));
      const distance = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (distance > worst) {
        worst = distance;
        index = i;
      }
    }
    if (worst > TOLERANCE * TOLERANCE) {
      keep[index] = 1;
      stack.push([a, index], [index, b]);
    }
  }
  return ring.filter((_, i) => keep[i]).map(([lon, lat]) => [Number(lon.toFixed(3)), Number(lat.toFixed(3))]);
}

function bounds(ring) {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lon, lat] of ring) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  return { midLon: (west + east) / 2, midLat: (south + north) / 2, size: Math.hypot(east - west, north - south) };
}

const response = await fetch(SOURCE, { signal: AbortSignal.timeout(180000) });
if (!response.ok) throw new Error(`下载失败：HTTP ${response.status}`);
const world = await response.json();

const features = [];
const report = [];
for (const [code, faction] of Object.entries(FACTION_BY_CODE)) {
  const sources = world.features.filter((feature) => (feature.properties.ADM0_A3 ?? feature.properties.adm0_a3) === code);
  if (sources.length === 0) {
    report.push(`${code}: NOT FOUND`);
    continue;
  }
  const polygons = [];
  let points = 0;
  for (const { geometry } of sources) {
    for (const part of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) {
      // 西经（夏威夷）加 360 度，和地图上单位标记的画法一致。
      const rings = part.map((ring) => ring.map(([lon, lat]) => [code === 'USA' && lon < 0 ? lon + 360 : lon, lat]));
      const { midLon, midLat, size } = bounds(rings[0]);
      // 美国只保留夏威夷；本土和阿拉斯加不在这张图的范围内。
      if (code === 'USA' && (midLat > 30 || midLon > 215)) continue;
      // 钓鱼岛一带不着色，免得被当成立场；test/territories.test.js 守着这一条。
      if (midLat > 25.5 && midLat < 26.1 && midLon > 123.3 && midLon < 124.7) continue;
      // 澳大利亚的亚南极岛屿不需要。
      if (midLat < -45 || size < MIN_SIZE) continue;
      const outer = simplify(rings[0]);
      if (outer.length < 4) continue;
      const holes = rings.slice(1).map(simplify).filter((ring) => ring.length >= 4);
      polygons.push([outer, ...holes]);
      points += outer.length + holes.reduce((sum, ring) => sum + ring.length, 0);
    }
  }
  features.push({ type: 'Feature', properties: { faction, code }, geometry: { type: 'MultiPolygon', coordinates: polygons } });
  report.push(`${code} -> ${faction}: ${polygons.length} polygons, ${points} points`);
}

const output = JSON.stringify({ type: 'FeatureCollection', source: 'Natural Earth 1:10m admin 0 countries (public domain), simplified', features });
await writeFile(new URL('../public/territories.json', import.meta.url), output, 'utf8');
report.push(`public/territories.json: ${output.length} bytes, ${features.length} features`);
console.log(report.join('\n'));
