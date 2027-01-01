"""核对索引和文件一一对应，卫星图一张不缺，图都能打开、大小对、道路文件能解析：OPEN=<数据目录> python verify_tiles.py"""
import glob, json, os, re, sys
from concurrent.futures import ThreadPoolExecutor
from PIL import Image
from build_relief import MAPS, PUBLIC
from build_sat import wanted
bad = total = size = 0
def picture(path):
    try:
        im = Image.open(path); im.load(); return im.size == (1024, 1024), os.path.getsize(path)
    except Exception: return False, 0
def road(path):
    try: body = json.load(open(path, encoding='utf8')); return set(body) == set('lnte') and len(body['l']) == 9, os.path.getsize(path)
    except Exception: return False, 0
for name, kind, check in (('relief', 'webp', picture), ('sat', 'webp', picture), ('roads', 'json', road)):
    src = open(f'{PUBLIC}/{name}-index.js', encoding='utf8').read(); known = set()
    for f, rows in re.findall(r'^  (\d+): (\[.*\]),$', src, re.M):
        f = int(f); known.add(str(f)); rows = json.loads(rows); want = set(); empty = set()
        for l, t, c, r, bits in rows:
            for at in range(c * r): (want if int(bits[at >> 2], 16) >> (at & 3) & 1 else empty).add(((l + at % c) % 2 ** f, t + at // c))
        have = {(int(os.path.basename(os.path.dirname(p))), int(os.path.basename(p).split('.')[0])) for p in glob.glob(f'{MAPS}/{name}/{f}/*/*.{kind}')}
        with ThreadPoolExecutor(8) as ex: res = list(ex.map(check, [f'{MAPS}/{name}/{f}/{x}/{y}.{kind}' for x, y in sorted(want & have)]))
        # 两块重叠的地方要说得一样
        broken = sum(not a for a, _ in res); clash = len(want & empty); gone = len({(x % 2 ** f, y) for x, y in wanted(f)} - have) if name == 'sat' else 0; bad += broken + len(want ^ have) + clash + gone; total += len(have); s = sum(v for _, v in res); size += s
        print(f'{name} {f}: {len(rows)} 块 索引 {len(want)} 文件 {len(have)} 缺 {len(want - have)} 多 {len(have - want)} 坏 {broken} 说法不一 {clash} 该做没做 {gone}，{s / 1e6:.1f} MB，最大 {max([v for _, v in res] or [0]) / 1024:.0f} KB')
    stray = [p for p in glob.glob(f'{MAPS}/{name}/**/*', recursive=True) if os.path.isfile(p) and not (p.endswith('.' + kind) and os.path.relpath(p, f'{MAPS}/{name}').split(os.sep)[0] in known) and not p.endswith('README.md')]; bad += len(stray); print(name, '多余的文件', len(stray), stray[:5])
print('共', total, '个文件', f'{size / 1e6:.0f} MB', '有问题' if bad else '全部对得上', bad); sys.exit(bool(bad))
