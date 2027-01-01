"""水深图里加一块“内陆”：离海岸 12 公里以上的陆地。江河是从陆地图里透出来的，垫上深一点的蓝才看得清。OPEN=<数据目录> python inland.py"""
import json, math, os, pickle
import numpy as np, shapely
from build_relief import OPEN, PUBLIC, W
f = f'{PUBLIC}/depth-tints.json'; data = json.load(open(f, encoding='utf8'))
data['features'] = [v for v in data['features'] if v['properties']['depth']]
pts = np.concatenate([np.array(r) for v in data['features'] for p in v['geometry']['coordinates'] for r in p]); west, south, east, north = *pts.min(0), *pts.max(0); print('范围', west, south, east, north)
merc = lambda lon, lat: (lon / 180 * W, math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) / math.pi * W)
land = np.array(pickle.load(open(f'{OPEN}/land/simple.pkl', 'rb'))); box = shapely.box(*merc(west, south), *merc(east, north))
land = shapely.union_all(shapely.intersection(land[shapely.intersects(land, box)], box))
# 范围的边不是海岸，不往里缩
edge = shapely.buffer(shapely.boundary(box), 20000, quad_segs=1)
inner = shapely.simplify(shapely.buffer(land, -14000, quad_segs=2), 3500); inner = shapely.union(inner, shapely.intersection(shapely.buffer(inner, 21000, quad_segs=1), shapely.intersection(edge, land)))
parts = [p for p in shapely.get_parts(shapely.simplify(inner, 3500)) if p.geom_type == 'Polygon' and p.area > 9e8]
def ring(r): a = np.array(r.coords); return [[round(x / W * 180, 2), round(math.degrees(2 * math.atan(math.exp(y / W * math.pi)) - math.pi / 2), 2)] for x, y in a]
coords = [[ring(p.exterior), *[ring(h) for h in p.interiors if shapely.Polygon(h).area > 4e8]] for p in parts]
data['source'] = 'NOAA ETOPO1 (public domain), simplified; the "depth": 0 part is derived from OpenStreetMap data, © OpenStreetMap contributors, ODbL 1.0 (https://opendatacommons.org/licenses/odbl/1-0/); indicative only, not for navigation'
data['features'].append({'type': 'Feature', 'properties': {'depth': 0}, 'geometry': {'type': 'MultiPolygon', 'coordinates': coords}})
open(f, 'w', encoding='utf8', newline='\n').write(json.dumps(data, ensure_ascii=False, separators=(',', ':'))); print(len(parts), '块', sum(len(r) for p in coords for r in p), '点', os.path.getsize(f) // 1024, 'KB')
