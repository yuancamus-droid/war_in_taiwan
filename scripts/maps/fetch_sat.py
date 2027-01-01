"""卫星图要先备好的东西，放进数据目录：
- s2/：2021 年影像的 1/16 缩略图，红绿蓝；有海岸的格子另存一份近红外，用来分清哪里是水。还有单独补的几处（s2.ISLANDS 和 s2.CLOUDY），各存一小块。
- bm/：NASA Blue Marble（2004 年 8 月），转成分块的 TIFF，免得每次整张解码。
用法：OPEN=<数据目录> python fetch_sat.py；改了 build_sat.py 的 tone() 之后再跑 python fetch_sat.py fit，重新对色。"""
import concurrent.futures as cf, json, math, os, pickle, subprocess, sys, time
import numpy as np, rasterio, shapely
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject, transform
from rasterio.windows import Window, from_bounds
from scipy import ndimage
import build_relief as B, build_sat as S, s2
W = S.W; BM = 'https://assets.science.nasa.gov/content/dam/science/esd/eo/images/bmng/bmng-base/august/world.200408.3x21600x'

def cells():
    """7 级以上每一格要用到的影像格子，加上拼远景用的。"""
    need = {s2.name(la, lo) for w, s, e, n in S.zones() for la in range(math.floor(s - S.FADE), math.ceil(n + S.FADE)) for lo in range(math.floor(w - S.FADE), math.ceil(e + S.FADE))}
    for f in range(7, 13):
        span = 2 * W / 2 ** f
        for x, y in S.wanted(f):
            x %= 2 ** f; l, t = -W + x * span - 15000, W - y * span + 15000
            for la in range(math.floor(B.lat_of(t - span - 30000)), math.floor(B.lat_of(t)) + 1):
                for lo in range(math.floor(l / W * 180), math.floor((l + span + 30000) / W * 180) + 1): need.add(s2.name(la, lo))
    return sorted(need & s2.CELLS)
def coastal(k, tree):
    la, lo = int(k[1:3]) * (1 if k[0] == 'N' else -1), int(k[4:]) * (1 if k[3] == 'E' else -1)
    return len(tree.query(shapely.box(*B.merc(lo - .03, la - .03), *B.merc(lo + 1.03, la + 1.03)), predicate='intersects')) > 0
def get(a):
    k, bands, path = a
    for turn in range(4):
        try:
            with rasterio.Env(**s2.ENV), rasterio.open(s2.url(k), overview_level=3) as src: a = src.read(bands)
            with open(path + '.part', 'wb') as out: (np.save(out, a) if bands == 4 else np.savez_compressed(out, a=a))
            os.replace(path + '.part', path); return True
        except rasterio.errors.RasterioIOError as e: last = e; time.sleep(2 + 4 * turn)
    print('没取到', path, last, flush=True); return False
def overviews():
    os.makedirs(S.S2C, exist_ok=True); tree = shapely.STRtree(shapely.boundary(np.array(pickle.load(open(f'{B.OPEN}/land/simple.pkl', 'rb'))))); todo = []
    for k in cells(): todo += [(k, [1, 2, 3], f'{S.S2C}/{k}.npz')] + ([(k, 4, f'{S.S2C}/{k}.nir.npy')] if coastal(k, tree) else [])
    todo = [v for v in todo if not os.path.exists(v[2])]; print('缩略影像还差', len(todo), flush=True)
    with cf.ThreadPoolExecutor(20) as ex: return sum(not ok for ok in ex.map(get, todo))
def islands():
    """每个岛四周几公里，红绿蓝和近红外，几天的影像求中位数。"""
    def read(cell, scene, band, lo, la, d):
        sat, day, n = scene.split('_')
        with rasterio.Env(**s2.ENV), rasterio.open(f'{s2.SCENES}{cell[:2]}/{cell[2]}/{cell[3:]}/{day[:4]}/{int(day[4:6])}/{sat}_{cell}_{day}_{n}_L2A/{band}.tif') as src:
            (x,), (y,) = transform('EPSG:4326', src.crs, [lo], [la]); w = from_bounds(x - d, y - d, x + d, y + d, src.transform).round_offsets().round_lengths().intersection(Window(0, 0, src.width, src.height)); a = src.read(1, window=w).astype('float32'); a[a == 0] = np.nan; return a, dict(crs=src.crs, transform=src.window_transform(w))
    for name, la, lo, km, cell, scenes in s2.ISLANDS + s2.CLOUDY:
        path = f'{S.S2C}/{name}.tif'
        if os.path.exists(path): continue
        with cf.ThreadPoolExecutor(8) as ex: got = [list(ex.map(lambda s: read(cell, s, band, lo, la, km * 1000), scenes.split())) for band in ('B04', 'B03', 'B02', 'B08')]
        a = np.nan_to_num(np.stack([np.nanmedian(np.stack([v[0] for v in band]), 0) for band in got]))
        cover = S.smooth(0, 1300, ndimage.distance_transform_edt(np.pad(a[1] > 0, 1))[1:-1, 1:-1] * 10)   # 第五层：盖几成，离边一公里多慢慢换过去
        if name in [c[0] for c in s2.CLOUDY]:
            # 亮度对齐合成影像（160 米一格，取比值的中位数），边上才看不出方框；海面不换
            at = got[0][0][1]; h, w = a.shape[1] // 16, a.shape[2] // 16; small = a[:, :h * 16, :w * 16].reshape(4, h, 16, w, 16).mean((2, 4)); base = np.zeros_like(small); d = km / 100
            for y in range(math.floor(la - d), math.floor(la + d) + 1):
                for x in range(math.floor(lo - d), math.floor(lo + d) + 1):
                    o = S.overview(s2.name(y, x))
                    if o is not None: part = np.zeros_like(small); reproject(o.astype('float32'), part, src_transform=from_origin(x, y + 1, 1 / 750, 1 / 750), src_crs='EPSG:4326', src_nodata=0, dst_nodata=0, dst_transform=at['transform'] * at['transform'].scale(16), dst_crs=at['crs'], resampling=Resampling.average); base = np.where(part[1] > 0, part, base)
            land = (base[1] > 0) & (small[1] > 0) & (S.wetness(base) < 0.5) & (S.wetness(small) < 0.5); cover *= 1 - ndimage.gaussian_filter(S.wetness(a), 3)
            gain = np.median(base[:3, land] / small[:3, land], 1); a[:3] *= gain[:, None, None]; print(name, '亮度乘', gain.round(2), flush=True)
        a = np.concatenate([a, cover[None] * 1000]).round().astype('uint16')
        with rasterio.open(path + '.part', 'w', driver='GTiff', count=5, height=a.shape[1], width=a.shape[2], dtype='uint16', nodata=0, compress='deflate', **got[0][0][1]) as out: out.write(a)
        os.replace(path + '.part', path); print(name, a.shape, flush=True)
def marble():
    os.makedirs(S.BM, exist_ok=True)
    for name, size, west, north, deg in (('world', '10800', -180, 90, 60), ('D1', '21600.D1', 90, 90, 240), ('D2', '21600.D2', 90, 0, 240), ('A1', '21600.A1', -180, 90, 240)):
        jpg, tif = f'{S.BM}/{name}.jpg', f'{S.BM}/{name}.tif'
        if os.path.exists(tif): continue
        subprocess.run(['curl', '-sSL', '--fail', '-o', jpg, f'{BM}{size}.jpg'], check=True)
        with rasterio.open(jpg) as a, rasterio.open(tif + '.part', 'w', driver='GTiff', width=a.width, height=a.height, count=3, dtype='uint8', crs='EPSG:4326', transform=from_origin(west, north, 1 / deg, 1 / deg), tiled=True, blockxsize=512, blockysize=512, compress='jpeg', photometric='ycbcr', jpeg_quality=92) as b:
            for y in range(0, a.height, 512): h = min(512, a.height - y); b.write(a.read(window=Window(0, y, a.width, h)), window=Window(0, y, a.width, h))
        os.replace(tif + '.part', tif); os.remove(jpg); print(name, flush=True)
def fit():
    """NASA 图的颜色 → 2021 年影像调色后的颜色：取东亚九块地方，2.4 公里一格，拟合二次式。"""
    f = 4; r = S.res(f); n = 512; X, Y = [], []; blur = lambda v: np.stack([ndimage.uniform_filter(c, 5) for c in v])
    for lon, lat in [(106, 45), (118, 45), (130, 45), (106, 32), (118, 32), (130, 36), (106, 20), (119, 19), (106, 12)]:
        left, top = B.merc(lon, lat); a, ok = S.coarse(left, top, n, r); m = S.marble(left, top, n, r); t = S.tone(a[:3]); i, j = int((left + W) // (B.SIZE * r)), int((W - top) // (B.SIZE * r)); S.start(f, {(i + u, j + v) for u in range(3) for v in range(3)})
        g = ndimage.binary_erosion(S.land_mask(left, top, n, r), iterations=2) & ok & (m.min(0) > 3) & (m.min(0) < 215) & (t.min(0) < 225); X.append(blur(m)[:, g][:, ::9]); Y.append(blur(t)[:, g][:, ::9])
    X, Y = np.concatenate(X, 1), np.concatenate(Y, 1); T = S.terms(X); C = np.linalg.solve(T @ T.T + np.diag([0] + [300.0] * 9), T @ Y.T).T
    print('样本', X.shape[1], '误差', np.sqrt(((C @ T - Y) ** 2).mean(1)).round(1)); json.dump(C.round(4).tolist(), open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'bm-match.json'), 'w'))

if __name__ == '__main__':
    if sys.argv[1:] == ['fit']: fit(); sys.exit()
    marble(); bad = overviews(); islands(); print('没取到', bad); sys.exit(bool(bad))
