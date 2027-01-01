"""把岸线和河湖整理成 build_relief.py 直接能用的样子（墨卡托平面坐标）：OPEN=<数据目录> python prepare_land.py。已经做好的岸线不重做，河湖每次重做。
岸线：https://osmdata.openstreetmap.de/data/land-polygons.html 的 simplified-land-polygons-complete-3857（land/simple.zip）和 land-polygons-split-4326（land/full.zip）。
河湖：extract.py 抽出来的；没下载 OpenStreetMap 数据的地方用 Natural Earth 的大湖（ne/lakes.zip）。"""
import glob, math, os, pickle
import numpy as np, pyogrio, shapely
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from build_relief import LAKE as SMALLEST, OPEN, W, areas, lat_of
def merc(p): return np.column_stack([p[:, 0] / 180 * W, np.log(np.tan(np.pi / 4 + np.radians(p[:, 1]) / 2)) / np.pi * W])
def land(name, source, box=None, fine=0, mask=None):
    path = f'{OPEN}/land/{name}.pkl'
    if os.path.exists(path): return
    g = shapely.from_wkb(pyogrio.raw.read(f'/vsizip/{OPEN}/land/{source}', columns=[], **({'bbox': box} if box else {'mask': mask} if mask else {}))[2])
    if box or mask: g = shapely.transform(g, merc)
    if fine: g = shapely.simplify(g, fine); g = g[~shapely.is_empty(g)]
    with open(path + '.part', 'wb') as out: pickle.dump(g, out, protocol=5)
    os.replace(path + '.part', path); print(name, len(g), flush=True)
FULL = 'full.zip/land-polygons-split-4326/land_polygons.shp'
land('simple', 'simple.zip/simplified-land-polygons-complete-3857/simplified_land_polygons.shp')
land('near', FULL, (114.5, 17, 129.2, 29.2))
land('east', FULL, (104, 4, 147, 47), 30)
# 东亚以外，基地和城市周围的细图也要细岸线
def degrees(f, l, t, r, b): span = 2 * W / 2 ** f; w = l / 2 ** f * 360 - 180; return shapely.box(w - 360 * (w >= 180), float(lat_of(W - b * span)), r / 2 ** f * 360 - 180 - 360 * (w >= 180), float(lat_of(W - t * span)))
cells = [degrees(f, *a) for f in (8, 9, 10) for a in areas(f)[1:]]
land('far', FULL, fine=30, mask=shapely.union_all([c for c in cells if not shapely.box(104, 4, 147, 47).contains(c)]))

# 河湖：形状、大小（平方公里）、平均宽（米）、是哪一类
POND, RIVER, LAKE = 0, 1, 2
PONDS = {'pond', 'basin', 'wastewater', 'aquaculture', 'reflecting_pool', 'salt_pond', 'farmland', 'stream_pool', 'drain', 'wetland'}
geoms, sort = [], []
for f in sorted(glob.glob(f'{OPEN}/osm/*.pkl')):
    for kind, name, p in pickle.load(open(f, 'rb'))[1]:
        geoms.append(p); long = 4 * math.pi * p.area / p.length ** 2 < 0.2
        sort.append(POND if kind in PONDS else RIVER if kind in ('river', 'riverbank', 'canal', 'stream', 'oxbow') or (kind == '-' and long) else LAKE)
        # 两座坝之间的一段江常标成水库：细长的水库再按江记一份，跟着整条江取舍
        if kind == 'reservoir' and long: geoms.append(p); sort.append(RIVER)
# 红河在河内西北缺一段江面（OpenStreetMap 上有人正在重画），照中线补，宽约 700 米。以后重新下载，要是已经补齐，就删掉这两行
geoms.append(shapely.buffer(shapely.LineString([(105.4921, 21.1598), (105.5092, 21.1557), (105.5188, 21.1542), (105.5383, 21.1525), (105.5652, 21.1521), (105.5746, 21.1568), (105.5853, 21.1576), (105.5992, 21.1603)]), 0.0032)); sort.append(RIVER)
geoms.append(shapely.buffer(shapely.LineString([(105.298, 21.261), (105.326, 21.2495)]), 0.0032)); sort.append(RIVER)
geoms = shapely.make_valid(np.array(geoms)); sort = np.array(sort)
def size(g): b = shapely.bounds(g); return shapely.area(g) * 111.32 ** 2 * np.cos(np.radians((b[:, 1] + b[:, 3]) / 2))
km2 = size(geoms)
# 一条江在数据里切成许多段：隔着不到 100 米的算成一条，整条一起取舍，不会断断续续
at = np.flatnonzero(sort == RIVER); tree = shapely.STRtree(geoms[at]); a, b = tree.query(geoms[at], predicate='dwithin', distance=0.001)
group = connected_components(coo_matrix((np.ones(len(a)), (a, b)), (len(at), len(at))))[1]; km2[at] = np.bincount(group, km2[at])[group]
print('osm', len(geoms), 'rivers', len(at), 'in', group.max() + 1, flush=True)
lakes = shapely.make_valid(shapely.from_wkb(pyogrio.raw.read(f'/vsizip/{OPEN}/ne/lakes.zip/ne_10m_lakes.shp', columns=[])[2]))
big = geoms[km2 > 3]; known = np.unique(shapely.STRtree(lakes).query(big, predicate='intersects')[1]); lakes = np.delete(lakes, known); print('lakes', len(lakes), 'known', len(known), flush=True)
geoms = np.concatenate([geoms, lakes]); km2 = np.concatenate([km2, size(lakes)]); sort = np.concatenate([sort, np.full(len(lakes), LAKE)])
# 最细的一级也不画的，不留
keep = km2 >= np.where(sort == POND, 0.5, min(SMALLEST.values())); geoms, km2, sort = geoms[keep], km2[keep], sort[keep]
# 最细的图一个像素 19 米，5 米以内的弯看不出来，去掉省内存
geoms = shapely.simplify(shapely.transform(geoms, merc), 5); bad = ~shapely.is_valid(geoms); geoms[bad] = shapely.make_valid(geoms[bad])
pickle.dump((geoms, km2, 2 * shapely.area(geoms) / shapely.length(geoms), sort), open(f'{OPEN}/land/rivers.pkl', 'wb'), protocol=5); print('water', len(geoms), 'fixed', bad.sum())
