"""沿海新填的陆地和离岸小岛里，色块盖不到的，按 OpenStreetMap 的岸线列出要补进 public/islets.js 的圆：OPEN=<数据目录> python fill_coast.py"""
import json, pickle, re, numpy as np, shapely
from build_relief import OPEN, PUBLIC, W
def merc(p): return np.column_stack([((p[:, 0] + 180) % 360 - 180) / 180 * W, np.log(np.tan(np.pi / 4 + np.radians(p[:, 1]) / 2)) / np.pi * W])
def back(x, y): return x / W * 180 % 360, float(np.degrees(2 * np.arctan(np.exp(y / W * np.pi)) - np.pi / 2))
def box(w, s, e, n): return shapely.box(*merc(np.array([[w, s]]))[0], *merc(np.array([[e, n]]))[0])
feats = json.load(open(f'{PUBLIC}/territories.json', encoding='utf8'))['features']; reach = 0.03 / 180 * W * 0.9; sides = {}
for f in feats: sides.setdefault(f['properties']['faction'], []).append(shapely.buffer(shapely.make_valid(shapely.transform(shapely.from_geojson(json.dumps(f['geometry'])), merc)), reach))
src = open(f'{PUBLIC}/islets.js', encoding='utf8').read()
for side, body in re.findall(r'(\w+): \[\n((?:    .*\n)+)  \]', src):
    for la, lo, r in re.findall(r'\[(-?[\d.]+), (-?[\d.]+), ([\d.]+)\]', body):
        c = merc(np.array([[float(lo), float(la)]]))[0]; sides[side].append(shapely.Point(*c).buffer(float(r) * 1000 / np.cos(np.radians(float(la)))))
cover = {k: shapely.union_all(v) for k, v in sides.items()}; allc = shapely.union_all(list(cover.values())); shapely.prepare(allc)
# 看哪些地方；台海一带（28.7 度以南、115 到 128.9 度）早就逐块补过
LOOK = shapely.union_all([box(108.3, 17.9, 115, 23.5), box(111, 15.7, 113, 17.2), box(116.5, 28.6, 123.9, 41.1), box(125, 33, 130, 37.55), box(128.5, 30, 145.3, 45.7), box(117, 12, 127, 19), box(119.7, 4.4, 127, 12), box(116.8, 7.6, 119.7, 12), box(119.33, 4.4, 119.7, 5.2), box(124.6, 37.7, 124.8, 38), box(112, -44, 154, -9.2), box(-161, 18.5, -154, 22.5)])
# 归属有争议、或者邻着没有着色的国家，一律不补
SKIP = shapely.union_all([box(127, 38.6, 139.2, 46), box(123.6, 39.6, 125, 41), box(131.6, 37, 132.2, 37.5), box(117.5, 14.9, 118, 15.4), box(145.2, 43, 146, 44.6), box(125, 37.4, 126.45, 38)])
land = np.concatenate([np.array(pickle.load(open(f'{OPEN}/land/{n}.pkl', 'rb'))) for n in ('east', 'far')]); land = land[shapely.intersects(land, LOOK)]; land = land[~shapely.covered_by(land, allc)]
rest = shapely.get_parts(shapely.difference(shapely.intersection(shapely.difference(land, allc), LOOK), SKIP)); rest = rest[shapely.get_type_id(rest) == 3]; pieces = shapely.get_parts(shapely.union_all(shapely.buffer(rest, 60)))
new = {}; skip = []; GRID = 9000
def circle(p): ring = shapely.minimum_bounding_circle(p); return shapely.get_coordinates(shapely.centroid(ring))[0], shapely.minimum_bounding_radius(p)
for whole in pieces:
    c0 = shapely.get_coordinates(shapely.centroid(whole))[0]; k = np.cos(np.radians(back(*c0)[1])); area = whole.area * k * k / 1e6
    if area < 0.6: continue
    d = sorted((shapely.distance(whole, v) * k / 1000, s) for s, v in cover.items()); side = d[0][1]
    lon, lat = back(*c0); near, other = d[0][0], d[1][0]
    if not (near <= 12 and other >= 25 or near <= 60 and other >= 4 * near + 25): skip.append(((round(lat, 3), round(lon, 3)), round(float(area), 1), [(round(float(a)), s) for a, s in d[:2]])); continue
    # 长条的切开，圆才不会伸进海里太远
    parts = [whole]
    if circle(whole)[1] > GRID * 0.7:
        x0, y0, x1, y1 = whole.bounds; parts = [q for x in np.arange(x0, x1, GRID) for y in np.arange(y0, y1, GRID) for q in shapely.get_parts(shapely.clip_by_rect(whole, x, y, x + GRID, y + GRID)) if q.area * k * k > 1e5]
    for q in parts:
        c, r = circle(q); lo, la = back(*c); new.setdefault(side, []).append((q.area, [round(la, 3), round(lo, 3), round(float(r) * k / 1000 + 0.2, 1)]))
for s in new: new[s] = [r for _, r in sorted(new[s], key=lambda v: -v[0])]
print({s: len(v) for s, v in new.items()}, '最大半径', {s: max(r[2] for r in v) for s, v in new.items()}); print('拿不准归谁、没列进去的：', *sorted(skip, key=lambda v: -v[1]), sep='\n')
for s, rows in new.items(): print(f'\n  {s}:', *(str(r) + ',' for r in rows))
