"""public/islets.js 里每个补色的圆，离它最近的国家是不是它标的那一方：OPEN=<数据目录> python circle_check.py <Natural Earth 各国边界 ne_10m_admin_0_countries.geojson>"""
import sys, json, re, collections, numpy as np, shapely
from build_relief import PUBLIC
src = open(f'{PUBLIC}/islets.js', encoding='utf8').read(); C = {}
for f in json.load(open(sys.argv[1], encoding='utf8'))['features']:
    g = shapely.make_valid(shapely.from_geojson(json.dumps(f['geometry']))); C.setdefault(f['properties']['ADM0_A3'], []).append(g)
C = {k: shapely.union_all(v) for k, v in C.items()}; names = list(C); OWN = {'roc': {'TWN'}, 'pla': {'CHN', 'HKG', 'MAC'}, 'jp': {'JPN'}, 'ph': {'PHL'}, 'kr': {'KOR'}, 'us': {'USA', 'GUM', 'MNP'}, 'au': {'AUS'}}
bad = []; n = collections.Counter()
for side, body in re.findall(r'(\w+): \[\n((?:    .*\n)+)  \]', src):
    for la, lo, r in re.findall(r'\[(-?[\d.]+), (-?[\d.]+), ([\d.]+)\]', body):
        la, lo, r = float(la), float(lo), float(r); k = np.cos(np.radians(la)); n[side] += 1; p = shapely.Point(lo * k, la); near = shapely.box(lo - 3, la - 3, lo + 3, la + 3); d = []
        for name in names:
            if not C[name].intersects(near): continue
            g = shapely.transform(shapely.intersection(C[name], near), lambda q: q * [k, 1]); d.append((round(float(shapely.distance(p, g)) * 111.2, 1), name))
        d.sort(); own = min([x for x, c in d if c in OWN[side]] or [999]); other = next(((x, c) for x, c in d if c not in OWN[side]), (999, '-'))
        # 圆盖到别国的地，或者离别国更近
        if other[0] < r + 1 or other[0] < own: bad.append((side, la, lo, r, 'own', own, 'other', other))
print(dict(n), '可疑', len(bad)); print(*bad[:80], sep='\n')
