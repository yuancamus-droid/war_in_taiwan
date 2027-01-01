"""从 Geofabrik 的 OpenStreetMap 数据里抽出道路、铁路、渡轮和水面：python extract.py <名字.osm.pbf> <输出.pkl>
主要道路全要；支路、街道和匝道只要 build_roads.py 的 fine_cells() 里的。先筛成小包再读坐标，省内存。"""
import collections, math, os, pickle, sys, time
import numpy as np, osmium, shapely
from osmium.filter import KeyFilter
from build_roads import fine_cells, grid
CLASS = {'motorway': 0, 'motorway_link': 0, 'trunk': 1, 'trunk_link': 1, 'primary': 2, 'primary_link': 2, 'secondary': 3, 'secondary_link': 3,
         'tertiary': 4, 'tertiary_link': 4, 'unclassified': 5, 'residential': 5, 'living_street': 5, 'road': 5}
FERRY, RAIL, RAMP = 6, 7, 8
src, out = sys.argv[1:3]; t = time.time(); small = src + '.small.osm.pbf'; KEYS = ('highway', 'route', 'railway', 'natural', 'waterway', 'landuse'); GRID = grid(fine_cells())
# 分区里没有一格要做街道的，一开始就只挑主要道路，省时间
b = osmium.io.Reader(src).header().box(); STREETS = not b.valid() or any(b.bottom_left.lon * 100 - 1 <= i <= b.top_right.lon * 100 and b.bottom_left.lat * 100 - 1 <= j <= b.top_right.lat * 100 for i, j in GRID)
def wet(g): return g.get('natural') == 'water' or g.get('waterway') in ('riverbank', 'dock') or g.get('landuse') == 'reservoir'
def road(g):
    c = CLASS.get(g.get('highway'))
    if c is None and g.get('route') == 'ferry': c = FERRY
    # 隧道里的也要：不然山区的铁路断成一截一截
    if c is None and g.get('railway') == 'rail' and not g.get('service'): c = RAIL
    if c is None or g.get('area') == 'yes': return None
    if (g.get('highway') or '').endswith('_link'): c = RAMP
    return c if STREETS or c not in (4, 5, RAMP) else None
ids = osmium.IdTracker(); n = 0
for o in osmium.FileProcessor(src, osmium.osm.WAY | osmium.osm.RELATION).with_filter(KeyFilter(*KEYS)):
    if o.is_way():
        if wet(o.tags) or road(o.tags) is not None: ids.add_way(o.id); n += 1
    elif wet(o.tags) and o.tags.get('type') == 'multipolygon': ids.add_relation(o.id); n += 1
ids.complete_backward_references(src, relation_depth=1)
if os.path.exists(small): os.remove(small)
with osmium.SimpleWriter(small) as w:
    for o in osmium.FileProcessor(src).with_filter(ids.id_filter()): w.add(o)
name = os.path.basename(src); print(name, '筛出', n, round(os.path.getsize(small) / 1e6), 'MB', round(time.time() - t), 's', flush=True); del ids
roads = []
for w in osmium.FileProcessor(small).with_locations('flex_mem').with_filter(KeyFilter('highway', 'route', 'railway')):
    if not w.is_way(): continue
    c = road(w.tags)
    if c is None: continue
    pts = [(p.lon, p.lat) for p in w.nodes if p.location.valid()]
    if len(pts) < 2 or (c in (4, 5, RAMP) and not any((math.floor(x * 100), math.floor(y * 100)) in GRID for x, y in pts)): continue
    g = w.tags.get; roads.append((c, g('ref') or '', g('name') or '', g('name:en') or '', np.array(pts)))
print(name, len(roads), 'ways', sum(len(r[4]) for r in roads), 'points', collections.Counter(r[0] for r in roads).most_common(), round(time.time() - t), 's', flush=True)
fab = osmium.geom.WKBFactory(); water = []; kinds = collections.Counter()
for a in osmium.FileProcessor(small).with_areas(KeyFilter('natural', 'waterway', 'landuse')).with_filter(KeyFilter('natural', 'waterway', 'landuse')):
    if not a.is_area() or not wet(a.tags): continue
    try: p = shapely.from_wkb(bytes.fromhex(fab.create_multipolygon(a)))
    except RuntimeError: continue
    # 太小的水面不要：细格里 0.01 平方公里，别处 0.25
    w_, s_, e_, n_ = p.bounds; km2 = p.area * 111.32 ** 2 * math.cos(math.radians((s_ + n_) / 2))
    if km2 < (0.01 if (math.floor((w_ + e_) * 50), math.floor((s_ + n_) * 50)) in GRID else 0.25): continue
    g = a.tags.get; kind = g('water') or g('waterway') or g('landuse') or '-'; kinds[kind] += 1; water.append((kind, g('name') or '', p))
os.remove(small); print(name, len(water), 'water', kinds.most_common(8), round(time.time() - t), 's', flush=True)
pickle.dump((roads, water), open(out + '.part', 'wb'), protocol=5); os.replace(out + '.part', out)
