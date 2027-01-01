"""读 ESA WorldCover 2021 的 Sentinel-2 合成影像（公开的 S3 存储桶，不用账号），重采样成墨卡托瓦片。合成影像里没有、缺一块或者有残云的几处，换成同一种卫星几个晴天的影像。"""
import json, math, os
import numpy as np, rasterio
from rasterio.windows import Window
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling
HERE = os.path.dirname(os.path.abspath(__file__)); OPEN = os.environ['OPEN']; CELLS = set(json.load(open(os.path.join(HERE, 's2-cells.json'))))
BASE = '/vsicurl/https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/rgbnir/2021/'
ENV = dict(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', CPL_VSIL_CURL_ALLOWED_EXTENSIONS='.tif', GDAL_HTTP_MULTIPLEX='YES', GDAL_HTTP_VERSION='2', GDAL_HTTP_MERGE_CONSECUTIVE_RANGES='YES', CPL_VSIL_CURL_CHUNK_SIZE='262144', GDAL_HTTP_MAX_RETRY='5', GDAL_HTTP_RETRY_DELAY='1', GDAL_NUM_THREADS='2')
W = 20037508.342789244; SIZE = 1024; DEG = 12000
# 合成影像缺的几处，多是小岛：名字、纬度、经度、四周几公里、影像格子、哪几天。取晴天的几景求中位数，云就没了（fetch_sat.py 先存到数据目录的 s2/）
SCENES = '/vsicurl/https://sentinel-cogs.s3.us-west-2.amazonaws.com/sentinel-s2-l2a-cogs/'
ISLANDS = [
    ('永暑礁', 9.55, 112.89, 8, '49PGL', 'S2B_20210725_0 S2A_20210511_0 S2A_20210501_0 S2A_20210521_0 S2B_20210615_0'),
    ('渚碧礁', 10.92, 114.085, 8, '49PHN', 'S2B_20210307_0 S2A_20211028_1 S2A_20211018_0 S2B_20210516_0 S2B_20210327_0 S2A_20210531_0'),
    ('美济礁', 9.91, 115.535, 8, '50PLR', 'S2B_20210304_0 S2A_20210617_0 S2B_20210712_0 S2A_20210217_0 S2B_20211119_1 S2B_20211030_1 S2B_20210930_0'),
    ('永兴岛', 16.835, 112.34, 8, '49QFU', 'S2A_20210124_0 S2A_20210213_0 S2A_20210305_0 S2B_20210129_0 S2A_20211011_0'),
    ('威克岛', 19.295, 166.63, 8, '58QFG', 'S2B_20231208_0 S2A_20240125_0 S2B_20241222_0 S2B_20251117_0 S2B_20230102_0'),
    ('硫磺岛', 24.78, 141.32, 8, '54RWN', 'S2B_20240131_0 S2A_20231127_0 S2B_20230205_0 S2B_20240121_0 S2C_20250301_0'),
    ('东沙岛', 20.685, 116.805, 16, '50QMH', 'S2B_20210513_0 S2B_20210202_0 S2A_20200712_0 S2A_20200602_0 S2B_20210523_0'),
    ('迪戈加西亚', -7.33, 72.42, 8, '43MBM', 'S2B_20211124_0 S2B_20210408_0 S2B_20210309_1 S2B_20200513_0 S2B_20200605_0 S2B_20231204_0'),
    ('鱼山岛', 30.305, 121.965, 8, '51RUP', 'S2A_20210115_1 S2A_20211111_1 S2B_20221231_0 S2B_20221221_0 S2B_20210130_1 S2A_20210922_1'),
    ('长江口', 31.16, 122.1, 20, '51RVQ', 'S2A_20220808_0 S2A_20210505_1 S2B_20211126_1 S2A_20211211_0 S2A_20210922_1 S2B_20221231_0'),
    ('黄河口', 37.84, 119.26, 8, '50SPG', 'S2A_20210908_1 S2A_20210501_1 S2A_20220715_0 S2B_20211013_1 S2B_20211112_1'),
    ('洋口港', 32.22, 121.54, 6, '51SUR', 'S2A_20211005_1 S2B_20211109_1 S2A_20211114_1 S2A_20211124_1')]
# 合成影像里有残云的几处，和 2021 年以后新填出来的厦门翔安机场：写法同上，只换陆地，亮度对齐合成影像。海岸山脉第一景几乎没云，算两份
CLOUDY = [
    ('海岸山脉', 23.25, 121.37, 25, '51QUF', 'S2C_20261105_0 S2C_20261105_0 S2B_20221221_0 S2B_20251016_0 S2A_20221027_0'),
    ('花莲北', 24.18, 121.6, 16, '51QUG', 'S2C_20250325_0 S2C_20251001_0 S2C_20261105_0 S2B_20260315_0 S2B_20230301_0 S2B_20220823_0'),
    ('兰屿', 22.05, 121.55, 8, '51QUE', 'S2A_20260401_1 S2B_20191028_1 S2B_20261230_0 S2B_20201002_1 S2A_20241125_0'),
    ('大嶝岛', 24.55, 118.345, 6, '50RPN', 'S2A_20261130_0 S2B_20261203_0 S2A_20261110_0 S2C_20261029_0 S2C_20261009_0 S2C_20260919_0')]
def url(key): return f'{BASE}{key[:3]}/ESA_WorldCover_10m_2021_v200_{key}_S2RGBNIR.tif'
def name(la, lo): lo = (lo + 180) % 360 - 180; return f"{'N' if la >= 0 else 'S'}{abs(la):02d}{'E' if lo >= 0 else 'W'}{abs(lo):03d}"
def lat_of(y): return math.degrees(2 * math.atan(math.exp(y / W * math.pi)) - math.pi / 2)
def res(f): return 2 * W / SIZE / 2 ** f
def nearby(left, top, span, among=ISLANDS + CLOUDY): return [name for name, la, lo, km, *_ in among if lat_of(top - span) - km / 100 < la < lat_of(top) + km / 100 and left / W * 180 - km / 100 < lo < (left + span) / W * 180 + km / 100]
def islands(out, left, top, r, among=ISLANDS + CLOUDY):
    """把单独补的几处盖到影像上，边上一公里多慢慢换过去；返回影像，和每一处盖了几成。"""
    n = out.shape[-1]; cover = np.zeros((n, n), 'float32')
    for name in nearby(left, top, n * r, among):
        with rasterio.open(f'{OPEN}/s2/{name}.tif') as s: part = np.zeros((5, n, n), 'float32'); reproject(rasterio.band(s, [1, 2, 3, 4, 5]), part, src_nodata=0, dst_nodata=0, dst_transform=from_origin(left, top, r, r), dst_crs='EPSG:3857', resampling=Resampling.average if r > 13 else Resampling.cubic)
        w = part[4].clip(0, 1000) / 1000; cover = np.maximum(cover, w); w = np.where(out[1] > 0, w, part[1] > 0); out = out * (1 - w) + part[:4] * w
    return out, cover
def read(f, left, top, n):
    """f 级：左上角墨卡托坐标 left、top，边长 n 像素的一块，返回 4×n×n 的反射率：红、绿、蓝、近红外（没有数据是 0）"""
    r = res(f); out = np.zeros((4, n, n), 'float32'); per = r / (2 * W) * 360 * DEG   # 一个像素合原图几个
    level = max(0, min(4, int(math.floor(math.log2(per) + 0.3)))); k = 2 ** level
    west, east, north, south = left / W * 180, (left + n * r) / W * 180, lat_of(top), lat_of(top - n * r)
    for la in range(math.floor(south), math.floor(north) + 1):
        for lo in range(math.floor(west), math.floor(east) + 1):
            key = name(la, lo)
            if key not in CELLS: continue
            with rasterio.open(url(key), **({'overview_level': level - 1} if level else {})) as s:
                d = DEG // k; x0, x1 = max(0, math.floor((west - lo) * d) - 3), min(d, math.ceil((east - lo) * d) + 3); y0, y1 = max(0, math.floor((la + 1 - north) * d) - 3), min(d, math.ceil((la + 1 - south) * d) + 3)
                if x1 <= x0 or y1 <= y0: continue
                a = s.read(window=Window(x0, y0, x1 - x0, y1 - y0)).astype('float32')
            part = np.zeros_like(out)
            reproject(a, part, src_transform=from_origin(lo + x0 / d, la + 1 - y0 / d, 1 / d, 1 / d), src_crs='EPSG:4326', src_nodata=0, dst_nodata=0, dst_transform=from_origin(left, top, r, r), dst_crs='EPSG:3857', resampling=Resampling.average if per / k > 1.3 else Resampling.cubic)
            out = np.where(part[1] > 0, part, out)   # 只看绿光：很暗的树林，红光或蓝光会正好是 0
    return islands(out, left, top, r)[0]
