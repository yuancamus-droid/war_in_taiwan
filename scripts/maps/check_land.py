"""拿未经筛选的全球岸线逐张核对陆地图：该有陆地的地方是不是都画了，有没有漏了高程、画成平地的。OPEN=<数据目录> python check_land.py [级别]"""
import os, sys, pickle, multiprocessing as mp
import build_relief as B
import numpy as np, shapely
from PIL import Image
from rasterio.features import rasterize
from rasterio.transform import from_origin
N = 64; S = {}
def begin(): g = np.array(pickle.load(open(f'{B.OPEN}/land/simple.pkl', 'rb'))); S['g'] = g; S['t'] = shapely.STRtree(g)
def draw(parts, l, t, span): return rasterize(parts, (N, N), transform=from_origin(l, t, span / N, span / N), fill=0, default_value=1, dtype='uint8', all_touched=False) if len(parts) else np.zeros((N, N), 'uint8')
def box_of(f, x, y): span = 2 * B.W / 2 ** f; l, t = -B.W + (x % 2 ** f) * span, B.W - y * span; return l, t, span
def shadow(path, box=None):
    """一张图分成 8×8 块，每块里明暗差多少；不全是陆地的块不算。"""
    im = Image.open(path).convert('RGBA'); a = np.asarray(im.crop(box) if box else im, float); n = len(a) // 8; a = a.reshape(8, n, 8, n, 4)
    return np.where(a[..., 3].min((1, 3)) > 250, a[..., :3].mean(-1).std((1, 3)), np.nan)
def flat(f, x, y, path):
    """粗一级的图上有山影，这一张没有：高程没下载到。"""
    up = f'{B.MAPS}/relief/{f - 1}/{x % 2 ** f // 2}/{y // 2}.webp'; i, j = x % 2 * 512, y % 2 * 512
    return f > 7 and os.path.exists(path) and os.path.exists(up) and ((shadow(path) < 1.2) & (shadow(up, (i, j, i + 512, j + 512)) > 4)).sum() > 3
def one(a):
    f, x, y, path = a; l, t, span = box_of(f, x, y); parts = B.cut(S['t'], S['g'], (l, t - span, l + span, t)); want = draw(parts, l, t, span)
    have = np.asarray(Image.open(path).convert('RGBA').getchannel('A').resize((N, N), Image.BOX)) / 255 if os.path.exists(path) else np.zeros((N, N))
    return x, y, ((want > 0) & (have < 0.1)).mean(), ((want == 0) & (have > 0.9)).mean(), os.path.exists(path) or float(shapely.area(parts).sum()) < B.res(f) ** 2, flat(f, x, y, path)   # 小岛占不到 8%，整张没画也要报
if __name__ == '__main__':
    levels = [int(v) for v in sys.argv[1].split(',')] if len(sys.argv) > 1 else list(B.COVER)
    geoms, km2, wide, sort = pickle.load(open(f'{B.OPEN}/land/rivers.pkl', 'rb'))
    with mp.Pool(4, begin) as pool:
        for f in levels:
            cells = sorted({(x, y) for l, t, r, b in B.areas(f) for x in range(l, r) for y in range(t, b)})
            rows = pool.map(one, [(f, x, y, f'{B.MAPS}/relief/{f}/{x % 2 ** f}/{y}.webp') for x, y in cells], chunksize=16)
            keep = geoms[np.where(sort == B.POND, km2 >= max(0.5, B.LAKE[f] * 12), km2 >= B.LAKE[f]) & ((sort != B.RIVER) | (f > 4) & (wide >= 0.4 * B.res(f)))]; tree = shapely.STRtree(keep); bad = []
            for x, y, miss, extra, there, plain in rows:
                if miss > 0.08:   # 扣掉江河湖泊
                    l, t, span = box_of(f, x, y); wet = draw(B.cut(tree, keep, (l, t - span, l + span, t)), l, t, span).mean(); miss -= wet
                if miss > 0.08 or extra > 0.08 or not there or plain: bad.append((round(float(miss), 2), round(float(extra), 2), x, y, round((x + .5) / 2 ** f * 360 - 180, 2), round(float(B.lat_of(B.W - (y + .5) * 2 * B.W / 2 ** f)), 2), there, '画平了' if plain else ''))
            print('级', f, '核对', len(cells), '张，不对的', len(bad), sorted(bad, reverse=True)[:25], flush=True)
