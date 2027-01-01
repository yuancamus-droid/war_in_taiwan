"""生成自带的陆地图 public/maps/relief/{f}/{x}/{y}.webp（1024 像素，海和河湖透明）和索引 public/relief-index.js。
用法：OPEN=<数据目录> python build_relief.py。已经有的图跳过，要重画就先删掉旧图。后面加 need 就只列出还缺哪些高程文件。
高程：远景用 AWS 公开高程图（terrarium），近景用 Copernicus GLO-30。岸线和河湖：OpenStreetMap。"""
import concurrent.futures as cf, json, math, os, pickle, re, sys, time
import numpy as np, rasterio, shapely
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling
from scipy import ndimage
from PIL import Image
W = 20037508.342789244
ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')); PUBLIC, UNITS = os.path.join(ROOT, 'public'), os.path.join(ROOT, 'config', 'units.json'); MAPS = os.path.join(PUBLIC, 'maps')
OPEN = os.environ['OPEN']; SIZE = 1024; PAD = 40
# 每一级做多大范围：[西, 南, 东, 北]，None 是全世界。f 级把世界横竖各分 2^f 张图；普通屏上地图第 f+2 级正好一比一。
WORLD, THEATRE, EAST_ASIA = None, (90, -45, 215, 50), (105, 5, 146, 46)
NEAR, CORE = (115, 17.6, 128.7, 28.7), (116.0, 21.6, 122.3, 27.6)
COVER = {1: WORLD, 2: WORLD, 3: WORLD, 4: WORLD, 5: THEATRE, 6: THEATRE, 7: EAST_ASIA, 8: EAST_ASIA, 9: NEAR, 10: NEAR, 11: CORE}
# 台海以外整片做细的大城市圈：长三角、珠三角、关东、京阪神、首尔一带、釜山一带、九州北部、马尼拉一带。道路和卫星图也用这张表
CITIES = [(119.4, 30.0, 122.4, 32.4), (112.6, 21.9, 115.1, 23.6), (138.9, 34.9, 140.6, 36.1), (134.9, 34.2, 136.1, 35.2), (126.4, 36.6, 127.6, 38.0), (128.3, 34.9, 129.4, 35.5), (129.4, 32.6, 131.3, 34.0), (120.0, 13.9, 121.5, 15.6)]
# 主范围以外的基地，和图上写了名字的城市，周围各补一小块，放大后才不糊：10 级做方圆 0.2 度，每远一级加倍
PATCH = range(5, 12)
# 多大的河湖才画（平方公里）。池塘、鱼塭、沉淀池太碎，另按大门槛算；江河按整条水系的大小算，再看这一级里够不够宽。
LAKE = {1: 20000, 2: 8000, 3: 2000, 4: 500, 5: 150, 6: 40, 7: 2, 8: 0.6, 9: 0.2, 10: 0.05, 11: 0.012}
POND, RIVER = 0, 1

def res(f): return 2 * W / SIZE / 2 ** f
def merc(lon, lat): return lon / 180 * W, math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) / math.pi * W
def lat_of(y): return np.degrees(2 * np.arctan(np.exp(y / W * math.pi)) - math.pi / 2)

# ---- 高程 ----
def dem_terr(f, left, top, n):
    """f 级 1024 像素的图对应 f+2 级的 256 像素高程瓦片，分辨率正好一样，直接拼。"""
    r = res(f); zz = f + 2; count = 2 ** zz; x0, y0 = round((left + W) / r), round((W - top) / r); out = np.zeros((n, n), 'float32')
    for ty in range(y0 // 256, (y0 + n - 1) // 256 + 1):
        for tx in range(x0 // 256, (x0 + n - 1) // 256 + 1):
            p = f'{OPEN}/terr/{zz}/{tx % count}/{ty}.png'
            if not os.path.exists(p): continue
            a = np.asarray(Image.open(p).convert('RGB'), 'float32'); a = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
            ax, ay = tx * 256 - x0, ty * 256 - y0; sx, sy = max(0, -ax), max(0, -ay); ex, ey = min(256, n - ax), min(256, n - ay)
            out[ay + sy:ay + ey, ax + sx:ax + ex] = a[sy:ey, sx:ex]
    return out
def dem_far(f, left, top, n, z=8):
    """把粗一些（z 级）的高程放大来用。"""
    r, far = res(f), res(z); l, t = math.floor((left + W) / far) - 2, math.floor((W - top) / far) - 2
    a = dem_terr(z, l * far - W, W - t * far, int(n * r / far) + 6); i = np.arange(n) + 0.5
    return ndimage.map_coordinates(a, np.meshgrid((W - top + i * r) / far - t - 0.5, (left + W + i * r) / far - l - 0.5, indexing='ij'), order=1)
def dem_patch(f, left, top, n):
    """赤道以南再细的高程出自另一家，要另外署名，所以把 8 级的放大来用。11 级比原数据还细，只为了岸线清楚，高程用 10 级的放大；台海一带仍用 GLO-30。"""
    return dem_far(f, left, top, n) if f > 8 and top < 0 else dem_glo(f, left, top, n, 10) if f > 10 else dem_terr(f, left, top, n)
def dem_glo(f, left, top, n, z=8):
    r = res(f); out = dem_terr(f, left, top, n) if f == 8 else dem_far(f, left, top, n, z)   # GLO-30 没下载的地方用 terrarium
    for la in range(math.floor(lat_of(top - n * r)), math.floor(lat_of(top)) + 1):
        for lo in range(math.floor(left / W * 180), math.floor((left + n * r) / W * 180) + 1):
            p = f'{OPEN}/glo/N{la:02d}_00_E{lo:03d}_DEM.tif'
            if not os.path.exists(p): continue
            with rasterio.open(p) as src:
                part = np.full((n, n), np.nan, 'float32')
                reproject(rasterio.band(src, 1), part, dst_nodata=np.nan, dst_transform=from_origin(left, top, r, r), dst_crs='EPSG:3857', resampling=Resampling.cubic if f >= 10 else Resampling.average)
                out = np.where(np.isnan(part), out, part)
    return out

# ---- 上色 ----
# 每个高度（米）是什么颜色
STOPS = np.array([10, 40, 100, 220, 400, 650, 1000, 1500, 2150, 2850, 3600, 4500, 6500], float)
RAMP = np.array([[240, 245, 189], [243, 246, 190], [225, 235, 186], [206, 224, 181], [193, 214, 176], [188, 211, 175], [186, 208, 175], [176, 201, 174], [164, 191, 170], [172, 199, 184], [194, 216, 206], [216, 227, 218], [238, 240, 236]], float)
COAST = np.array([58, 92, 104], float)
def calm(dem, metres, f):
    """近景里，平地上的房屋和田埂会变成一片麻点：坡度小的地方换成抹匀的高程。"""
    if f < 8: return dem
    wide = ndimage.gaussian_filter(dem, {8: 1.5, 9: 2.5}.get(f, 4)); gy, gx = np.gradient(wide)
    keep = np.clip((np.hypot(gx, gy) / metres - 0.025) / 0.07, 0, 1)
    return wide * (1 - keep) + ndimage.gaussian_filter(dem, 0.5) * keep
def light(dem, metres, az, alt):
    """az 是光从哪边来：正北起顺时针的度数。315 是左上角，地图的惯例；弄反了山脊会看成山谷。"""
    gy, gx = np.gradient(dem); gy, gx = gy / metres, gx / metres; slope = np.arctan(np.hypot(gx, gy)); aspect = np.arctan2(gy, -gx); e = math.radians(alt)
    return (np.sin(e) * np.cos(slope) + np.cos(e) * np.sin(slope) * np.cos(math.pi / 2 - math.radians(az) - aspect)) / math.sin(e)
def ground(f, left, top, n):
    """Natural Earth 的地表颜色（沙漠黄、森林绿），远景用；调亮到和近处的颜色接得上。"""
    r = res(f); out = np.zeros((3, n, n), 'uint8')
    with rasterio.open(f'{OPEN}/ne/NE1_HR_LC.tif') as src:
        for shift in (0, 2 * W):   # 180 度以东的接着往右画
            part = np.zeros((3, n, n), 'uint8')
            reproject(rasterio.band(src, [1, 2, 3]), part, src_crs='EPSG:4326', dst_transform=from_origin(left - shift, top, r, r), dst_crs='EPSG:3857', resampling=Resampling.average if f < 4 else Resampling.bilinear)
            out = np.where(out.any(0), out, part)
    return out.transpose(1, 2, 0).astype(float)
def tint(earth, high):
    """近海小岛在 Natural Earth 里没有颜色（纯白），用高度的颜色补上。"""
    blank = ndimage.gaussian_filter(ndimage.maximum_filter((earth.min(-1) > 246).astype(float), 5), 1.5)[..., None]
    grey = earth.mean(-1, keepdims=True); earth = np.clip((grey + (earth - grey) * 1.15) * 1.03, 0, 250); return earth * (1 - blank) + high * blank
def paint(dem, f, left, top):
    # 远景山体小，影子浅一些；近景重一些，才看得出山势
    boost, floor, form = (1.15 * 1.34 ** (10 - f), 0.46, 0.28) if f <= 6 else (1.5 * 1.3 ** max(10 - f, 0), 0.36, 0.36)
    rows = top - (np.arange(dem.shape[0]) + 0.5) * res(f); metres = (res(f) * np.cos(np.radians(lat_of(rows))))[:, None]
    # 越远越要夸大起伏，否则山是平的
    d = calm(np.maximum(dem, -5), metres, f) * boost; big = ndimage.gaussian_filter(d, 5)
    s = (1 - form) * (0.72 * light(d, metres, 315, 45) + 0.16 * light(d, metres, 260, 55) + 0.12 * light(d, metres, 10, 55)) + form * light(big, metres, 315, 45)
    height = ndimage.gaussian_filter(dem, 1.5); rgb = np.stack([np.interp(height, STOPS, RAMP[:, c]) for c in range(3)], -1)
    # 远景用地表的颜色；近景在东亚按高度上色，东亚以外的小块夹在远景图里，仍用地表的颜色。交界处两度宽的一带慢慢过渡，不然是一条笔直的线
    (west, south, east, north), lon, lat = EAST_ASIA, (left + (np.arange(len(dem)) + 0.5) * res(f)) / W * 180, lat_of(rows)
    near = np.clip(np.minimum(np.minimum(lon - west, east - lon), np.minimum(lat - south, north - lat)[:, None]) / 2, 0, 1)[..., None] if f > 6 else np.zeros((1, 1, 1))
    if near.min() < 1: rgb = rgb * near + tint(ground(f, left, top, len(dem)), rgb) * (1 - near)
    dark = np.clip(s, 0, 1)[..., None]; bright = np.clip(s - 1, 0, 0.7)[..., None]
    return np.clip(rgb * (floor + (1 - floor) * dark) + np.array([-8, -2, 8]) * (1 - dark) + (255 - rgb) * np.minimum(bright, 0.6), 0, 255)

# ---- 岸线和河湖 ----
def share(shapes, left, top, r, over=4):
    n = SIZE * over
    if not len(shapes): return np.zeros((SIZE, SIZE))
    return rasterize(shapes, out_shape=(n, n), transform=from_origin(left, top, r / over, r / over), fill=0, default_value=1, dtype='uint8').reshape(SIZE, over, SIZE, over).mean((1, 3))
def cut(tree, geoms, box): 
    hit = tree.query(shapely.box(*box)); parts = shapely.clip_by_rect(geoms[hit], *box) if len(hit) else np.array([])
    return parts[~shapely.is_empty(parts)] if len(parts) else parts
G = {}
def start(f, patch):
    read = lambda name: np.array(pickle.load(open(f'{OPEN}/land/{name}.pkl', 'rb')))
    if patch and f > 7: G['land'] = np.concatenate([read('east'), read('far')])
    elif patch:
        # 东亚用细岸线，外面用粗的。欧亚大陆是一整块，只切掉重叠的部分，不能整块扔掉
        simple, box = read('simple'), shapely.box(*merc(104, 4), *merc(147, 47)); hit = shapely.intersects(simple, box)
        G['land'] = np.concatenate([read('east'), simple[~hit], shapely.get_parts(shapely.difference(shapely.make_valid(simple[hit]), box))])
    else: G['land'] = read('simple' if f <= 7 else 'east' if f <= 9 else 'near')   # near 只裁到东经 129.2 度，9 级的图还要再往东一点
    # 只留这一级用得到的，省内存
    span = 2 * W / 2 ** f; boxes = [shapely.box(-W + l * span - shift, W - b * span, -W + r * span - shift, W - t * span) for l, t, r, b in (areas(f)[1:] if patch else areas(f)[:1]) for shift in (0, 2 * W)]
    here = lambda g: g[np.unique(shapely.STRtree(g).query(boxes)[1])]
    G['land'] = here(G['land']); G['land_tree'] = shapely.STRtree(G['land']); G['dem'] = dem_patch if patch else dem_terr if f <= 7 else dem_glo
    geoms, km2, wide, sort = pickle.load(open(f'{OPEN}/land/rivers.pkl', 'rb'))
    keep = np.where(sort == POND, km2 >= max(0.5, LAKE[f] * 12), km2 >= LAKE[f]) & ((sort != RIVER) | (f > 4) & (wide >= 0.4 * res(f)))
    G['water'] = here(geoms[keep]); G['water_tree'] = shapely.STRtree(G['water'])
def job(a):
    f, x, y = a; name = f'{MAPS}/relief/{f}/{x % 2 ** f}/{y}.webp'
    if os.path.exists(name): return x, y, os.path.getsize(name)
    r = res(f); span = SIZE * r; left, top = -W + x * span, W - y * span; wrap = 2 * W if x >= 2 ** f else 0
    box = (left - wrap - r, top - span - r, left - wrap + span + r, top + r); land = share(cut(G['land_tree'], G['land'], box), left - wrap, top, r)
    if land.max() == 0: return x, y, 0
    wet = share(cut(G['water_tree'], G['water'], box), left - wrap, top, r); land = ndimage.gaussian_filter(np.clip(land - wet, 0, 1), 0.5)
    img = paint(G['dem'](f, left - PAD * r, top + PAD * r, SIZE + 2 * PAD), f, left - PAD * r, top + PAD * r)[PAD:-PAD, PAD:-PAD]
    # 河湖的边描得比海岸淡：窄河两岸挨着，描重了会断成一截一截的
    edge = ((1 - np.abs(2 * land - 1)) * np.where(wet > 0, 0.45, 1))[..., None]
    pic = np.dstack([img * (1 - edge) + COAST * edge, 255 * np.minimum(1, land * 2)]).round().astype('uint8')
    os.makedirs(os.path.dirname(name), exist_ok=True); Image.fromarray(pic).save(name + '.part', 'WEBP', quality=62, alpha_quality=80, method=5); os.replace(name + '.part', name); return x, y, os.path.getsize(name)

def tiles(f, w, s, e, n):
    span = 2 * W / 2 ** f; a, b = merc(w, n), merc(e, s)
    return [int((a[0] + W) // span), int((W - a[1]) // span), int((b[0] + W) // span) + 1, int((W - b[1]) // span) + 1]
def spots():
    """基地和写了名字的城市：[纬度, 经度]"""
    towns = re.findall(r"['\"], (-?[\d.]+), (-?[\d.]+), \d", open(f'{PUBLIC}/labels-data.js', encoding='utf8').read())
    return [(u['lat'], u['lon'] % 360) for u in json.load(open(UNITS, encoding='utf8'))['units']] + [(float(a), float(o)) for a, o in towns]
def areas(f):
    """这一级做哪几块：[左, 上, 右, 下]，按图数，右和下不含。第一块是主范围，其余是外面的基地和城市。"""
    main = tiles(f, *COVER[f]) if COVER[f] else [0, 0, 2 ** f, 2 ** f]; out = []; reach = 0.2 * 2 ** (10 - f); area = lambda b: (b[2] - b[0]) * (b[3] - b[1])
    for box in [tiles(f, *b) for b in CITIES + [(lon - reach, lat - reach, lon + reach, lat + reach) for lat, lon in spots()]] if f in PATCH else []:
        if box[0] >= main[0] and box[1] >= main[1] and box[2] <= main[2] and box[3] <= main[3]: continue
        while True:   # 挨得近的合成一块
            near = next((b for b in out if area([min(b[0], box[0]), min(b[1], box[1]), max(b[2], box[2]), max(b[3], box[3])]) <= area(b) + area(box)), None)
            if near is None: break
            out.remove(near); box = [min(near[0], box[0]), min(near[1], box[1]), max(near[2], box[2]), max(near[3], box[3])]
        out.append(box)
    return [main, *out]

def missing():
    """还缺哪些高程文件。1～5 级连海上的也要：卫星图按水深画海面（build_sat.py 的 sea）。"""
    tree = shapely.STRtree(np.array(pickle.load(open(f'{OPEN}/land/simple.pkl', 'rb')))); glo = [(la, lo) for la in range(17, 29) for lo in range(115, 129)]
    # GLO-30 一格一度，整格是海的没有文件
    need = {'glo/N{:02d}_00_E{:03d}_DEM.tif'.format(*glo[i]) for i in np.unique(tree.query([shapely.box(*merc(lo, la), *merc(lo + 1, la + 1)) for la, lo in glo], predicate='intersects')[0])}
    for f in COVER:
        span = 2 * W / 2 ** f; n = 2 ** (f + 2)
        for k, (l, t, r, b) in enumerate(areas(f)):
            if f > 8 and (k == 0 or t >= 2 ** (f - 1)) or f > 10: continue   # 主范围的近景用 GLO-30，赤道以南用 8 级的放大，11 级用 10 级的放大
            cells = [(x, y) for x in range(l, r) for y in range(t, b)]; boxes = [shapely.box(-W + (x % 2 ** f) * span, W - (y + 1) * span, -W + (x % 2 ** f + 1) * span, W - y * span) for x, y in cells]
            for i in range(len(cells)) if f <= 5 else np.unique(tree.query(boxes, predicate='intersects')[0]): need |= {f'terr/{f + 2}/{u % n}/{v}.png' for u in range(4 * cells[i][0] - 1, 4 * cells[i][0] + 5) for v in range(max(0, 4 * cells[i][1] - 1), min(n, 4 * cells[i][1] + 5))}
    return sorted(p for p in need if not os.path.exists(f'{OPEN}/{p}'))

if __name__ == '__main__':
    lack = missing()
    if sys.argv[1:] == ['need']: print(*lack, sep='\n'); sys.exit()
    if lack: sys.exit(f'还缺 {len(lack)} 张高程，先跑 fetch-terr.mjs')   # 缺的会当成海平面，画成一块平地
    index = []
    for f in COVER:
        t0 = time.time(); boxes = areas(f); have = set(); size = 0
        cells = [{(x, y) for x in range(l, r) for y in range(t, b)} for l, t, r, b in boxes]
        for patch, want in ((False, cells[0]), (True, set().union(*cells[1:]) - cells[0])):
            if not want: continue
            with cf.ProcessPoolExecutor(min(4, len(want)), initializer=start, initargs=(f, patch)) as pool: done = [d for d in pool.map(job, [(f, x, y) for x, y in sorted(want)], chunksize=4) if d[2]]
            have |= {d[:2] for d in done}; size += sum(d[2] for d in done)
        rows = []
        for l, t, r, b in boxes:
            bits = [(x, y) in have for y in range(t, b) for x in range(l, r)]; bits += [False] * (-len(bits) % 4)
            rows.append([l, t, r - l, b - t, ''.join(f'{sum(v << i for i, v in enumerate(bits[k:k + 4])):x}' for k in range(0, len(bits), 4))])
        index.append(f'  {f}: {json.dumps(rows)},\n')
        print(f'f{f}: {len(have)} 张，外面 {len(boxes) - 1} 块，{size / 1e6:.1f} MB，每张 {size / max(1, len(have)) / 1024:.1f} KB，{time.time() - t0:.0f} s', flush=True)
    open(f'{PUBLIC}/relief-index.js', 'w', encoding='utf8', newline='\n').write('// 有哪些陆地图：每一级分几块，每块是 [最左列, 最上行, 列数, 行数, 位图]，0 是整格都是海。由 scripts/maps/build_relief.py 生成，不要手改。\nexport const RELIEF = {\n' + ''.join(index) + '};\n')
