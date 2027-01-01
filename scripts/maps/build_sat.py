"""生成自带的卫星图 public/maps/sat/{f}/{x}/{y}.webp（1024 像素，海面也画好，不透明）和索引 public/sat-index.js。
用法：OPEN=<数据目录> python build_sat.py [级别,...] [先只做这些地方，如 22.6,120.3;35.3,139.7]；不写就全做。已经有的图跳过，断了可以接着做。要先跑 fetch_sat.py。
陆地和近岸：ESA WorldCover 2021 的 Sentinel-2 合成影像，10 米一个像素（s2.py 现取现用，不用账号）；它缺的几个小岛用某一天的晴空影像。缩小以后，东亚、澳大利亚和基地以外的陆地：NASA Blue Marble。海面：按 AWS 公开高程图里的海深画。"""
import concurrent.futures as cf, functools, json, math, os, pickle, sys, time
import numpy as np, rasterio, shapely
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling
from scipy import ndimage
from PIL import Image
import build_relief as B, s2
W, OPEN, MAPS, SIZE = B.W, B.OPEN, B.MAPS, B.SIZE
S2C, BM = f'{OPEN}/s2', f'{OPEN}/bm'
QUALITY = 50
# 第 f 级一个像素是 2W/1024/2^f 米，到 12 级正好是原图的 10 米。离海多少公里以内，台海大陆一侧做到最细；台湾全岛都做
COAST_KM = 25
def reach(f): return 0.07 * 2 ** (12 - f)   # 基地和写了名字的城市周围做多大（度）；大城市圈整片只做到 10 级
def box(f, a): l, t, r, b = B.tiles(f, *a); return {(x, y) for x in range(l, r) for y in range(max(0, t), min(2 ** f, b))}
# 缩小的图（6 级以下）里，这些范围也用 2021 年的影像，再往外 FADE 度慢慢换成 NASA 的图：放大到 7 级换成近景时颜色才不跳。澳大利亚基地多，整个都用
AUSTRALIA, FADE = (112, -44, 154, -10), 5
@functools.lru_cache(maxsize=1)
def zones():
    def whole(a): l, t, r, b = B.tiles(7, *a); d = 360 / 128; w = (l * d) % 360 - 180; return w, float(B.lat_of(W - b * res(7) * SIZE)), w + (r - l) * d, float(B.lat_of(W - t * res(7) * SIZE))
    got = {AUSTRALIA} | {whole(a) for a in [B.EAST_ASIA, *B.CITIES] + [(lo - reach(7), la - reach(7), lo + reach(7), la + reach(7)) for la, lo in B.spots()]}
    return sorted(a for a in got if not any(b != a and b[0] <= a[0] and b[1] <= a[1] and b[2] >= a[2] and b[3] >= a[3] for b in got))
# 单独补影像的几处，整片礁盘都要；钓鱼岛和太平岛影像不缺，只是不在基地和城市周围，也做到最细
def reefs(f): return set().union(*(box(f, (lo - km / 111, la - km / 111, lo + km / 111, la + km / 111)) for la, lo, km in [i[1:4] for i in s2.ISLANDS] + [(25.73, 123.51, 6), (10.377, 114.365, 3)]))
def patches(f): return set().union(*(box(f, (lo - reach(f), la - reach(f), lo + reach(f), la + reach(f))) for la, lo in B.spots()), *(box(f, a) for a in B.CITIES if f <= 10))

def smooth(a, b, v): t = np.clip((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def res(f): return 2 * W / SIZE / 2 ** f
def coarser(r): return max(1, round(res(8) / r))   # 近景的几个像素合 153 米的一格；正好整除，相邻的图用的是同一套粗格子

# ---- 影像 ----
def tone(a):
    """反射率变成屏幕颜色：去掉一点雾，提亮暗部，亮处慢慢收，屋顶不死白。全图用同一组数，相邻的图才接得上。"""
    x = np.clip((a - np.array([90, 150, 190], 'float32')[:, None, None]) * np.array([0.92, 1, 1.08], 'float32')[:, None, None] / 2900, 0, None); x = x / (1 + np.maximum(x - 0.7, 0) * 0.6)
    x = np.clip(x, 0, 1) ** (1 / 1.75); g = x.mean(0, keepdims=True); return np.clip(g + (x - g) * 1.15, 0, 1) * 255
def wetness(a):
    """水面在近红外里是黑的：1 是水，0 是陆地。很深很清的海几乎全黑，比不出绿和近红外谁大，只看近红外。"""
    return np.maximum(smooth(0.02, 0.18, (a[1] - a[3]) / (a[1] + a[3] + 1)), 1 - smooth(300, 600, a[3]))
def rivers(f, x, y, pic):
    """江河里的浑水。浑水在近红外里不黑，光看影像分不出来；大江大河在陆地图里是透明的，借来认。"""
    for up in range(f):
        p = f'{MAPS}/relief/{f - up}/{x >> up}/{y >> up}.webp'
        if os.path.exists(p):
            n = SIZE >> up; i, j = (x % 2 ** up) * n, (y % 2 ** up) * n; a = Image.open(p).convert('RGBA').getchannel('A').crop((i, j, i + n, j + n)).resize((SIZE, SIZE), Image.BILINEAR)
            return ndimage.binary_opening(np.asarray(a) < 128, iterations=2 << up) & (pic[3] < pic[0] * 1.5)   # 草木的近红外比红光亮得多
    return np.zeros((SIZE, SIZE), bool)
@functools.lru_cache(maxsize=40)
def overview(key):
    p = f'{S2C}/{key}'
    if not os.path.exists(p + '.npz'): return None
    # 近红外只存了有海岸的格子；别处用不着，记成陆地
    a = np.load(p + '.npz')['a']; return np.concatenate([a, np.load(p + '.nir.npy')[None] if os.path.exists(p + '.nir.npy') else np.minimum(a[1:2], 30000) * 2])
def coarse(left, top, n, r):
    """160 米的缩略影像，拼成墨卡托的一块：四个波段和哪里有数据"""
    out = np.zeros((4, n, n), 'float32'); west, east, north, south = left / W * 180, (left + n * r) / W * 180, B.lat_of(top), B.lat_of(top - n * r)
    for la in range(math.floor(south), math.floor(north) + 1):
        for lo in range(math.floor(west), math.floor(east) + 1):
            a = overview(s2.name(la, lo))
            if a is None: continue
            part = np.zeros_like(out); reproject(a.astype('float32'), part, src_transform=from_origin(lo, la + 1, 1 / 750, 1 / 750), src_crs='EPSG:4326', src_nodata=0, dst_nodata=0, dst_transform=from_origin(left, top, r, r), dst_crs='EPSG:3857', resampling=Resampling.average if r > 220 else Resampling.cubic if r < 130 else Resampling.bilinear)
            out = np.where(part[1] > 0, part, out)
    if r > 3000:   # 像素很大时，正好压在两格交界上的那一行、一列两边都不认，照旁边的补上
        gap = out[1] <= 0; i = ndimage.distance_transform_edt(gap, return_distances=False, return_indices=True); out = np.where(gap & ~ndimage.binary_opening(gap, np.ones((2, 2))), out[:, i[0], i[1]], out)
    out = s2.islands(out, left, top, r)[0]; return out, out[1] > 0
# NASA 那张图的颜色换算成上面的调子：在东亚两种图都有的地方拟合出来的。改了 tone() 要重新拟合（fetch_sat.py fit）
MATCH = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'bm-match.json')))
def terms(a): r, g, b = a / 255; one = np.ones_like(r); return np.stack([one, r, g, b, r * r, g * g, b * b, r * g, g * b, r * b])
def marble(left, top, n, r):
    out = np.zeros((3, n, n), 'float32')
    for name in ('world', 'D1', 'D2', 'A1') if r < 2600 else ('world',):
        with rasterio.open(f'{BM}/{name}.tif') as src:
            for shift in (0, 2 * W):   # 180 度以东的接着往右画
                part = np.zeros_like(out); reproject(rasterio.band(src, [1, 2, 3]), part, dst_nodata=0, dst_transform=from_origin(left - shift, top, r, r), dst_crs='EPSG:3857', resampling=Resampling.average if r > 3000 else Resampling.cubic)
                out = np.where(part.sum(0) > 0, part, out)
    return out

# ---- 海面 ----
DEPTH = np.array([0, 15, 40, 80, 150, 400, 1500, 3500, 6000, 9000], float)
SEA = np.array([[42, 102, 112], [36, 92, 105], [30, 81, 97], [25, 72, 90], [21, 63, 82], [17, 54, 74], [14, 46, 67], [11, 38, 58], [9, 31, 50], [7, 25, 42]], float)
def sea(f, left, top, n):
    """海深只细到一公里多：先在粗的格子上算好深浅和海底起伏，再抹匀放大。"""
    z = min(f, 5); far = B.res(z); r = res(f); m = 8; l, t = math.floor((left + W) / far) - m, math.floor((W - top) / far) - m; k = int(n * r / far) + 2 * m + 2
    dem = B.dem_terr(z, l * far - W, W - t * far, k); rows = W - (t + np.arange(k) + 0.5) * far; metres = (far * np.cos(np.radians(B.lat_of(np.clip(rows, -W * .99, W * .99)))))[:, None]
    # 浅海里孤零零的坏点（四周几米深，一个点几百米）换成四周的深度；东引以东、海峡中线旁边还有一个十公里宽的假深坑，四周只有 70 米深，抹平
    near = ndimage.median_filter(dem, 5); dem = np.where((near < 0) & (near > -200) & (dem < 3 * near - 60), near, dem); px, py = B.merc(121.04, 26.46); cols = (l + np.arange(k) + 0.5) * far - W
    dem = np.where(np.hypot.outer(rows - py, cols - px) < 15500, np.maximum(dem, -75), dem)
    deep = ndimage.gaussian_filter(np.clip(-dem, 0, None), 0.8); shade = B.light(ndimage.gaussian_filter(np.minimum(dem, 0), 0.8) * (5 if z > 3 else 12), metres, 315, 45)
    rgb = np.stack([np.interp(deep, DEPTH, SEA[:, c]) for c in range(3)]) * (0.45 + 0.55 * np.clip(shade, 0.35, 1.5)) * (1 + 0.45 * np.clip((4.5 - f) / 2, 0, 1))   # 远景里海占大半，提亮一点才不沉闷
    i = np.arange(n) + 0.5; at = np.meshgrid((W - top + i * r) / far - t - 0.5, (left + W + i * r) / far - l - 0.5, indexing='ij')
    return np.stack([ndimage.map_coordinates(c, at, order=1 if far / r < 1.5 else 3, mode='nearest') for c in rgb]).astype('float32')

def around(left, top, r, metres):
    """附近的海水和陆地在影像里平常是什么颜色：153 米的格子上算，海水取离岸 600 米以外的，按 2.5 公里抹匀。四周多看 9 公里，相邻的图才接得上。附近什么都没有的地方是 0。"""
    step = coarser(r); R = r * step; m = math.ceil(9000 / (metres * step)); k = SIZE // step + 2 * m; rough, ok = coarse(left - m * R, top + m * R, k, R); land = land_mask(left - m * R, top + m * R, k, R)
    t = tone(rough[:3]); s = 2500 / (metres * step); i = (np.arange(SIZE) + 0.5) / step - 0.5 + m; at = np.meshgrid(np.arange(3), i, i, indexing='ij'); blur = lambda a: ndimage.gaussian_filter(a, s, truncate=3)
    def mean(w):
        g = blur(w); c = np.stack([blur(c * w) / (g + 1e-9) for c in t]); far = g < 1e-6
        if far.any() and not far.all(): j = ndimage.distance_transform_edt(far, return_distances=False, return_indices=True); c = c[:, j[0], j[1]]   # 再远的地方照最近的来
        return ndimage.map_coordinates(c, at, order=1).astype('float32')
    sea_ = ok & ~land; off = ndimage.distance_transform_edt(~land) * metres * step
    return mean((sea_ & (off > 600)) + 1e-3 * sea_), mean((ok & land & (wetness(rough) < 0.5)) + 0.0)

# ---- 一张图 ----
G = {}
def start(f, cells):
    names = ['simple'] if f <= 7 else ['simple', 'east', 'near', 'far']; span = 2 * W / 2 ** f; c = np.array(sorted(cells)); x = c[:, 0] % 2 ** f
    boxes = shapely.box(-W + x * span - 6000, W - (c[:, 1] + 1) * span - 6000, -W + (x + 1) * span + 6000, W - c[:, 1] * span + 6000); got = []
    for name in names: g = np.array(pickle.load(open(f'{OPEN}/land/{name}.pkl', 'rb'))); got.append(g[np.unique(shapely.STRtree(g).query(boxes)[1])])
    G['land'] = np.concatenate(got); G['tree'] = shapely.STRtree(G['land'])
def land_mask(left, top, n, r):
    parts = B.cut(G['tree'], G['land'], (left, top - n * r, left + n * r, top)); return rasterize(parts, (n, n), transform=from_origin(left, top, r, r), fill=0, default_value=1, dtype='uint8').astype(bool) if len(parts) else np.zeros((n, n), bool)
def compose(f, x, y):
    x %= 2 ** f; r = res(f); span = SIZE * r; left, top = -W + x * span, W - y * span; metres = r * math.cos(math.radians(B.lat_of(top - span / 2)))
    # 离岸多远不用太准：近景隔四个像素算一次，省时间
    water = sea(f, left, top, SIZE); inner = max(min(10000, 4000 * 2 ** (12 - f)), 3 * r); k = 4 if f >= 9 else 1; m = math.ceil(max(3200, inner) / (metres * k)) + 1; wide = land_mask(left - m * k * r, top + m * k * r, SIZE // k + 2 * m, r * k)
    if not wide.any() and (f < 7 or not s2.nearby(left, top, span)): return water, wide, None
    def far(mask): d = ndimage.distance_transform_edt(mask) * metres * k if not mask.all() else np.full(mask.shape, 1e9); at = (np.arange(SIZE) + 0.5) / k - 0.5 + m; return ndimage.map_coordinates(d, np.meshgrid(at, at, indexing='ij'), order=1)
    here = land_mask(left, top, SIZE, r); off = far(~wide)
    # 江口的水面在岸线数据里算陆地：离海 inner 米以内的水慢慢换成海的颜色，不然海岸线横穿江口的地方是一条硬边
    mouth = 1 - smooth(0, inner, far(wide))
    if f >= 7:
        # 影像只盖到离岸几公里，边上是一格一格的：离边一公里以内就淡出。粗格子上算，相邻的图才接得上
        step = coarser(r); m = math.ceil(1400 / (metres * step)) + 1; rough, ok = coarse(left - m * step * r, top + m * step * r, SIZE // step + 2 * m, r * step)
        at = np.meshgrid(*[(np.arange(SIZE) + 0.5) / step - 0.5 + m] * 2, indexing='ij'); fine = lambda a: ndimage.map_coordinates(a, at, order=1)
        show = (1 - smooth(900, 3000, off)) * fine(smooth(0, 1300, ndimage.distance_transform_edt(ok) * step * metres))
        reef = s2.islands(np.zeros_like(rough), left - m * step * r, top + m * step * r, r * step, s2.ISLANDS)[1]
        pic = s2.read(f, left, top, SIZE) if f >= 9 else rough[:, m:-m, m:-m]; hole = pic[1] <= 0
        if hole.any() and f >= 9:
            solid = fine(ok + 0.0); pic = np.where(hole & (solid > 0.5), np.stack([fine(c * ok) for c in rough]) / np.maximum(solid, 0.5), pic); hole = pic[1] <= 0
        holes = float((hole & here).sum() / max(1, here.sum())); rgb = tone(pic[:3]); wet = np.maximum(wetness(pic), rivers(f, x, y, pic) & here)
        # 陆地上缺影像的地方涂成附近陆地的颜色；附近也没有，就涂成沙地
        nearsea, nearland = around(left, top, r, metres); blank = hole & here; rgb = np.where(blank, np.where(nearland.max(0) > 20, nearland, np.array([150, 148, 118], 'float32')[:, None, None]), rgb); wet = np.where(blank, 0, wet)
        # 单独补的小岛：离岸远的礁盘也画。礁盘比海水青绿，或者亮得多；海面反光是灰的，不画
        if reef.any(): d = rgb - nearsea; show = np.maximum(show, fine(smooth(0.5, 1, reef)) * smooth(8, 25, ndimage.gaussian_filter(np.maximum((d[1] + d[2]) / 2 - d[0], d.max(0) - 40), 30 / metres)))
        # 影像里的近岸海水偏棕偏紫，直接贴上去，每个岛外面都会有一圈光晕：只留它和附近海水的明暗差别（礁盘、航道、浑水），加到画好的海面上
        # 岸线以外露出来的沙洲、新填的陆地，照影像画。薄雾和海面反光也会让近红外变亮，所以要亮得多才算；很浑的水也亮，但红光更亮
        wet = np.where(here, wet, np.maximum(wet, 1 - smooth(900, 1600, pic[3]) * smooth(0.74, 0.88, pic[3] / (pic[0] + 1))))
        painted = water + (rgb - nearsea) * np.where(hole & ~here, 0, np.where(here, 1, show)); show = np.where(here, 1 - wet * mouth, np.where(hole, 0, show) * (1 - wet)); water = painted
    else:
        rough, ok = coarse(left, top, SIZE, r); rgb = tone(rough[:3]); holes = 0
        i = np.arange(SIZE) + 0.5; lon = (left + i * r) / W * 180; lat = B.lat_of(np.clip(top - i * r, -W * .9999, W * .9999)); away = np.full((SIZE, SIZE), 99.0)
        for w, s, e, n in zones(): away = np.minimum(away, np.hypot.outer(np.maximum(0, np.maximum(s - lat, lat - n)), np.maximum(0, np.maximum(w - lon, lon - e))))
        mix = np.where(ok, 1 - smooth(0, FADE, away), 0)
        if mix.min() < 1:
            far = marble(left, top, SIZE, r)
            far = np.clip(np.tensordot(np.array(MATCH), terms(far), 1), 0, 255)
            rgb = rgb * mix + far * (1 - mix)
        # 缩得越小，颜色平均下来越灰，补回来；沙漠本来就艳，不补
        g = rgb.mean(0, keepdims=True); rgb = g + (rgb - g) * (1 + 0.14 * (6.5 - f) * (1 - smooth(0.35, 0.7, np.ptp(rgb, 0) / (rgb.max(0) + 1))))
        show = np.where(here, 1 - np.maximum(wetness(rough), rivers(f, x, y, rough)) * mix * mouth, 1 - smooth(0.3, 1.5 if f < 6 else 3, off / metres))
    show = ndimage.gaussian_filter(show.astype('float32'), 0.6)
    return rgb * show + water * (1 - show), here, holes
def save(f, x, y, rgb):
    path = f'{MAPS}/sat/{f}/{x % 2 ** f}'; os.makedirs(path, exist_ok=True); name = f'{path}/{y}.webp'; Image.fromarray(np.clip(rgb, 0, 255).transpose(1, 2, 0).round().astype('uint8')).save(name + '.part', 'WEBP', quality=QUALITY, method=5); os.replace(name + '.part', name); return os.path.getsize(name)
def one(a):
    f, x, y = a
    for turn in range(4):
        try:
            with rasterio.Env(**s2.ENV): rgb, land, holes = compose(f, x, y)
            return x, y, save(f, x, y, rgb), holes or 0
        except Exception as e: last = e; time.sleep(3 + 5 * turn)
    print('没画成', f, x, y, repr(last), flush=True); return x, y, 0, 0
def work(a):   # 取图要等网络，所以一个进程里同时做几张
    with cf.ThreadPoolExecutor(a[1]) as ex: return list(ex.map(one, a[0]))

# ---- 做哪些格 ----
def coastal(f, cells, km):
    """只留有陆地（或离陆地 km 公里以内）的格。"""
    g = np.array(pickle.load(open(f'{OPEN}/land/simple.pkl', 'rb'))); span = 2 * W / 2 ** f; c = sorted(cells); p = np.array(c); x = p[:, 0] % 2 ** f; d = km * 1000
    return {c[i] for i in np.unique(shapely.STRtree(g).query(shapely.box(-W + x * span - d, W - (p[:, 1] + 1) * span - d, -W + (x + 1) * span + d, W - p[:, 1] * span + d), predicate='intersects')[0])}
def wanted(f):
    if f <= 4: return {(x, y) for x in range(2 ** f) for y in range(2 ** f)}
    if f <= 6: return {(x, y) for l, t, r, b in B.areas(f) for x in range(l, r) for y in range(t, b)}
    if f == 7: return box(f, B.EAST_ASIA) | patches(f)
    if f <= 11: return coastal(f, box(f, B.EAST_ASIA if f == 8 else B.NEAR if f <= 10 else B.CORE) | patches(f), km=2) | reefs(f)
    core = coastal(f, box(f, B.CORE), km=2); g = np.array(pickle.load(open(f'{OPEN}/land/simple.pkl', 'rb'))); g = g[shapely.STRtree(g).query(shapely.box(*B.merc(114, 19), *B.merc(124, 30)))]; shore = shapely.STRtree(shapely.boundary(g)); span = 2 * W / 2 ** f
    c = sorted(core); at = shapely.points([((x + .5) * span - W, W - (y + .5) * span) for x, y in c]); near = set(np.unique(shore.query(at, predicate='dwithin', distance=COAST_KM * 1000 / math.cos(math.radians(24)))[0])); taiwan = B.merc(119.9, 0)[0]
    return {v for i, v in enumerate(c) if i in near or (v[0] + .5) * span - W > taiwan} | coastal(f, patches(f), km=2) | reefs(f)
def write_index():
    """按磁盘上有哪些图写索引，返回还差多少张。"""
    rows = []; lack = 0
    for f in range(1, 13):
        want = wanted(f); have = {(x, y) for x, y in want if os.path.exists(f'{MAPS}/sat/{f}/{x % 2 ** f}/{y}.webp')}; left = set(have); areas = []; lack += len(want) - len(have)
        while left:   # 挨着的格子归成一块，块里没有的格子记 0
            todo = [left.pop()]; group = set(todo)
            while todo:
                x, y = todo.pop()
                for p in [(x + i, y + j) for i in (-2, -1, 0, 1, 2) for j in (-2, -1, 0, 1, 2)]:
                    if p in left: left.remove(p); group.add(p); todo.append(p)
            xs, ys = [p[0] for p in group], [p[1] for p in group]; a, b, w, h = min(xs), min(ys), max(xs) - min(xs) + 1, max(ys) - min(ys) + 1
            bits = [(x, y) in have for y in range(b, b + h) for x in range(a, a + w)]; bits += [False] * (-len(bits) % 4); areas.append([a, b, w, h, ''.join(f'{sum(v << i for i, v in enumerate(bits[k:k + 4])):x}' for k in range(0, len(bits), 4))])
        rows.append(f'  {f}: {json.dumps(sorted(areas, key=lambda v: -v[2] * v[3]))},\n'); print('索引', f, '要', len(want), '有', len(have), '块', len(areas), flush=True)
    open(f'{B.PUBLIC}/sat-index.js', 'w', encoding='utf8', newline='\n').write('// 有哪些卫星图：格式同 relief-index.js，0 是没有这一张，要用粗一级的。由 scripts/maps/build_sat.py 生成，不要手改。\nexport const SAT = {\n' + ''.join(rows) + '};\n'); return lack

if __name__ == '__main__':
    only = [tuple(map(float, p.split(','))) for p in sys.argv[2].split(';')] if len(sys.argv) > 2 else None
    for f in map(int, sys.argv[1].split(',')) if len(sys.argv) > 1 else range(1, 13):
        t = time.time(); cells = wanted(f)
        if only: cells &= set().union(*(box(f, (lo - .03, la - .03, lo + .03, la + .03)) for la, lo in only))
        todo = sorted(c for c in cells if not os.path.exists(f'{MAPS}/sat/{f}/{c[0] % 2 ** f}/{c[1]}.webp')); print('级', f, '要', len(cells), '还差', len(todo), flush=True)
        if not todo: continue
        # 远景每张要拼几百格缩略影像，挨个做；近景主要在等网络，每个进程同时做几张
        threads = 1 if f < 9 else 4; size = 2 if f < 9 else 16; lots = [[(f, x, y) for x, y in todo[i:i + size]] for i in range(0, len(todo), size)]; done = total = 0; worst = []
        with cf.ProcessPoolExecutor(min(4, len(lots)), initializer=start, initargs=(f, todo)) as pool:
            for got in cf.as_completed([pool.submit(work, (lot, threads)) for lot in lots]):
                got = [v for v in got.result() if v[2]]; done += len(got); total += sum(v[2] for v in got); worst += [(round(v[3], 2), v[0], v[1]) for v in got if v[3] > 0.02]
                print(f'  {done}/{len(todo)} {total / 1e6:.0f} MB {time.time() - t:.0f} s', flush=True)
        print('级', f, '画成', done, '没画成', len(todo) - done, f'{total / 1e6:.1f} MB 每张 {total / max(1, done) / 1024:.0f} KB {time.time() - t:.0f} s 陆上缺影像', sorted(worst, reverse=True)[:12], flush=True)
    lack = write_index(); print('还差', lack, '张，再跑一次' if lack else '张'); sys.exit(bool(lack))
