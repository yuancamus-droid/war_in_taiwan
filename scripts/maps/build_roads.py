"""把道路切成 public/maps/roads/{z}/{x}/{y}.json，并生成索引 public/roads-index.js。
用法：OPEN=<数据目录> python build_roads.py。每次全部重做，做之前先清掉旧的。
两套：z=8 给地图 9～11 级用，只有干道；z=11 给 12 级以上用，全部街道，只做 fine_cells() 那些格：台海一带整块，外面几个大城市圈，以及每个基地、每个写了名字的城市周围。别处放得再大也用 z=8 那一套：只有主要道路和路牌，不写路名。
路名和路牌逐级单独排好位置：互相不压，也避开镇名。数据：OpenStreetMap（ODbL 1.0）。"""
import collections, functools, glob, json, math, os, pickle, re, shutil, time
import numpy as np, shapely
from build_relief import CITIES, MAPS, OPEN, PUBLIC, THEATRE, UNITS, spots as places, tiles
BOX = (115.0, 17.6, 128.9, 28.7)
AROUND = 0.2   # 基地和写了名字的城市周围做多少度
FINE = 11
# 前六类由大到小：高速、快速、干道、次干道、支路、街道
STREET, FERRY, RAIL, RAMP = 5, 6, 7, 8
MAIN = {0, 1, 2, 3, FERRY, RAIL}
# 每一套：地图级别从几到几；收哪几类路；一张瓦片横竖各分多少单位（和 roads.js 的 UNITS 一致）；多小的弯折去掉（单位）
SETS = {8: (range(9, 12), {0, 1, 2, 3, 4, FERRY, RAIL}, 8192, 2), 11: (range(12, 15), {0, 1, 2, 3, 4, 5, FERRY, RAIL, RAMP}, 2048, 1)}
# 哪一类路从地图第几级开始写路牌、路名
NUMBER_FROM = [9, 9, 11, 12]
# 远景里任意两块路牌至少隔多少像素，不然一屏几十块
APART = {9: 180, 10: 180, 11: 150}
NAME_FROM = [11, 11, 12, 12, 13, 14]
FONT = 11
CJK = re.compile('[ぁ-ヿ㐀-鿿가-힣]')

# 夏威夷的经度接着 180 度往东数
def merc(p): return np.column_stack([p[:, 0] % 360 / 360 + 0.5, 0.5 - np.log(np.tan(np.pi / 4 + np.radians(p[:, 1]) / 2)) / (2 * np.pi)])
def fine_areas():
    """细的一套做哪几块：[左, 上, 右, 下]，右和下不含，每一块都整块做满。第一块是 BOX，只要整格都在里面的：跨边的格子会有一半没有街道。"""
    n = 2 ** FINE
    def cells(w, s, e, t): (x0, y0), (x1, y1) = merc(np.array([[w, t], [e, s]])) * n; return x0, y0, x1, y1
    x0, y0, x1, y1 = cells(*BOX); main = (math.ceil(x0), math.ceil(y0), math.floor(x1), math.floor(y1)); out = []
    inside = lambda a, b: a[0] >= b[0] and a[1] >= b[1] and a[2] <= b[2] and a[3] <= b[3]
    for a in sorted((tuple(int(v) + k for v, k in zip(cells(*b), (0, 0, 1, 1))) for b in CITIES + [(lo - AROUND, la - AROUND, lo + AROUND, la + AROUND) for la, lo in places()]), key=lambda a: -(a[2] - a[0]) * (a[3] - a[1])):
        if not any(inside(a, b) for b in [main, *out]): out.append(a)
    return [main, *out]
@functools.lru_cache(maxsize=1)
def fine_cells(): return {(x, y) for l, t, r, b in fine_areas() for x in range(l, r) for y in range(t, b)}
def grid(cells):
    """这些格盖住的 0.01 度小方块，用来快快地判断一条路在不在里面。"""
    n = 2 ** FINE; out = set()
    for x, y in cells:
        w = x / n * 360 - 180; up, low = (math.degrees(2 * math.atan(math.exp(math.pi * (1 - 2 * v / n))) - math.pi / 2) for v in (y, y + 1)); w = w - 360 if w >= 180 else w
        out |= {(i, j) for i in range(math.floor(w * 100) - 1, math.floor((w + 360 / n) * 100) + 2) for j in range(math.floor(low * 100) - 1, math.floor(up * 100) + 2)}
    return out
# 拉丁字母的名字里混着“Bus”“dam”“G72”“4-31-10M”这些，不是路名
def junk(s): return not CJK.search(s) and (len(s) < 4 or len(re.findall('[a-z]', s)) < 3)
def width(s): return sum(FONT if ord(ch) > 0x2e7f else FONT * 0.56 for ch in s)

@functools.lru_cache(maxsize=2)
def region(path):
    """一个分区的全部道路，和每条路的外框（度）"""
    ways = pickle.load(open(path, 'rb'))[0]
    if not ways: return [], np.zeros((0, 4))
    p = np.concatenate([w[4] for w in ways]); at = np.r_[0, np.cumsum([len(w[4]) for w in ways])[:-1]]; lo = p[:, 0] % 360
    return ways, np.column_stack([np.minimum.reduceat(lo, at), np.minimum.reduceat(p[:, 1], at), np.maximum.reduceat(lo, at), np.maximum.reduceat(p[:, 1], at)])
REGIONS = {}   # 每个分区的外框，第一遍记下，后面只读用得到的
def load(box, main):
    """box 里的路。main 是粗的那一套：台海以外只要主要道路，不要路名。"""
    seen = set(); rows = []
    for path in sorted(glob.glob(f'{OPEN}/osm/*.pkl')):
        if path in REGIONS and not meet(REGIONS[path], box): continue
        ways, edge = region(path)
        if len(ways) and path not in REGIONS: REGIONS[path] = (*edge[:, :2].min(0), *edge[:, 2:].max(0))
        for i in np.flatnonzero((edge[:, 2] > box[0]) & (edge[:, 0] < box[2]) & (edge[:, 3] > box[1]) & (edge[:, 1] < box[3])):
            c, ref, name, en, p = ways[i]; far = not meet(edge[i], BOX)
            if main and (c not in SETS[8][1] or far and c not in MAIN): continue
            key = (c, len(p), *p[0], *p[-1])   # 两份数据交界处的路会各有一份
            if key in seen: continue
            seen.add(key)
            if main and far: name = en = ''
            rows.append((c, plate(ref), *title(name, en), merc(p)))
    return rows
def meet(a, b): return a[2] > b[0] and a[0] < b[2] and a[3] > b[1] and a[1] < b[3]
def plate(ref):
    # 夏威夷、关岛的编号写作“I H1”“HI 50”“GU 1”，路牌上只有后半截
    ref = re.sub(r'^(I|HI|GU|US)[ -]+', '', re.split(r'[;；/,]', ref)[0].strip(' =').upper()).replace(' ', '')
    # 路牌要有数字；“旧S202”“123县道”不是挂着的牌子
    return ref if re.search(r'\d', ref) and not re.search('[旧舊老道路線线]', ref) and len(ref) <= 6 else ''
@functools.lru_cache(maxsize=200000)
def title(name, en):
    name = re.split(r'[;；/]', name)[0].strip(' ='); en = re.split(r'[;；]', en)[0].strip(' =')
    # 香港、澳门的路名是中文接外文，太长，排不下：中文界面只写中文，外文给英文界面
    two = re.match(r'(.*[ぁ-ヿ㐀-鿿])(?:\s+|(?=[A-Za-z]{3}))((?:\d+(?:st|nd|rd|th)\b|[A-Za-zÀ-ɏ]).*)', name)
    if two: name, en = two[1], en or two[2]
    # 也有反过来写的：“Min'An Avenue - 民安大道”
    two = re.match(r'([A-Za-zÀ-ỹ].*[a-z])\s+(?:[–-]\s+)?([ぁ-ヿ㐀-鿿]{2,})$', name)
    if two: name, en = two[2], en or two[1]
    # 香港的“青山公路－元朗段”只写“青山公路”
    cut = re.sub(r'(?<=[路街道線线])[—–－-][^—–－-]*段$', '', name)
    if cut != name: name, en = cut, re.sub(r'\s+[–-]\s.*', '', en)
    # 菲律宾等地的路名本来就是拉丁字母，没有另写英文名
    if not en and not CJK.search(name): en = name
    # “高雄—成都”这类是路线的起讫点，不是路名
    if re.search(r'[—–－-]|\d{4,}|未知|在建|废弃|通行止|戻る', name): name = ''
    # 括号里是旧名、方向之类的说明
    name = re.sub(r'\s*[（(].*', '', name)
    if len(name) < 2 or width(name) > 135 or junk(name): name = ''
    # “仁爱路二段”只写“仁爱路”：短，而且整条路连得起来
    name = re.sub(r'(?<=[路街道線线])[一二三四五六七八九十]+段$', '', name); en = re.sub(r',?\s*\b(Section|Sec\.?)\s*\d+\s*[,.]?\s*', ' ', en).strip(' ,.').replace('’', "'")
    for long, short in (('Road', 'Rd'), ('Street', 'St'), ('Avenue', 'Ave'), ('Boulevard', 'Blvd')): en = re.sub(rf'\b{long}\b', short, en)
    if CJK.search(en) or width(en) > 150 or junk(en) or en in ('Expressway', 'Highway') or 'closed' in en: en = ''
    return name, en

def lines_of(rows): 
    pts = [r[4] for r in rows]; return shapely.linestrings(np.concatenate(pts), indices=np.repeat(np.arange(len(pts)), [len(p) for p in pts])) if rows else np.array([])

def towns():
    """镇名占的地方：[x, y, 从第几级开始写, 宽, 是不是写在圆点右边]"""
    out = []
    for f in ('labels-data.js', 'small-towns.js'):
        for zh, en, lat, lon, z in re.findall(r"""\[["']([^"']+)["'],\s*["']((?:[^"'\\]|\\.|'(?=\w))+)["'],\s*(-?[\d.]+),\s*(-?[\d.]+),\s*(\d+)\]""", open(f'{PUBLIC}/{f}', encoding='utf8').read()):
            x, y = merc(np.array([[float(lon), float(lat)]]))[0]; out.append((x, y, int(z), max(len(zh) * 13, len(en) * 7.2) + 4, f[0] == 'l'))
    return out

def tidy(rows, scale):
    """一套文件里不要哪些铁路和渡轮，以及留下的渡轮线。scale 是整个世界合多少像素。"""
    drop = set(); rail = [i for i, r in enumerate(rows) if r[0] == RAIL]; boss = {i: i for i in rail}; at = {}; long = collections.Counter()
    def top(i):
        while boss[i] != i: boss[i] = boss[boss[i]]; i = boss[i]
        return i
    for i in rail:
        for p in map(tuple, rows[i][4]): boss[top(i)] = top(at.setdefault(p, i))
    size = dict(zip(rail, shapely.length(LINES[rail]) * scale))
    for i in rail: long[top(i)] += size[i]
    # 孤零零的短铁路是厂矿专用线，远看像划痕
    drop |= {i for i in rail if long[top(i)] < 40}
    # 走向相同又挨得近的渡轮线只留一条，不然港口外叠成一大把；只是交叉的照画
    gap = 12 / scale; kept = []; ferry = [i for i, r in enumerate(rows) if r[0] == FERRY]
    for i in sorted(ferry, key=lambda i: -shapely.length(LINES[i])):
        p = shapely.get_coordinates(shapely.segmentize(LINES[i], gap)); drop.add(i)
        tree = shapely.STRtree(kept); near = np.zeros(len(p), bool); near[tree.query(shapely.points(p), 'dwithin', gap)[0]] = True
        start = 0
        for end in [*(np.flatnonzero(np.diff(near)) + 1), len(p)]:   # 一段一段看：贴着别的线走了很远的才去掉
            if near[start] and end - start > 8: near[start:end] = True
            else: near[start:end] = False
            start = end
        ends = lambda k: shapely.get_coordinates(shapely.shortest_line(tree.geometries[tree.nearest(shapely.points(p[k]))], shapely.points(p[k])))[:1]
        for part in np.split(np.arange(len(p)), np.flatnonzero(np.diff(near)) + 1):
            if near[part[0]] or len(part) < 2: continue
            # 从别的线上岔出来的，接到那条线上
            kept.append(shapely.linestrings(np.concatenate([ends(part[0]) if part[0] else p[:0], p[part], ends(part[-1]) if part[-1] < len(p) - 1 else p[:0]])))
    return drop, np.array(kept)

class Room:
    """记住哪些 6 像素的小格已经有字。"""
    def __init__(self): self.used = set()
    def cells(self, x, y, w, h, turn=0.0):
        c, s = math.cos(turn), math.sin(turn)
        us = np.arange(-w / 2, w / 2 + 5.9, 6); vs = np.arange(-h / 2, h / 2 + 5.9, 6); u, v = np.meshgrid(us, vs)
        return set(zip(((x + u * c - v * s) // 6).astype(int).ravel().tolist(), ((y + u * s + v * c) // 6).astype(int).ravel().tolist()))
    def take(self, cells):
        if self.used & cells: return False
        self.used |= cells; return True

def chain(members):
    """把同名的路段首尾相接连成长线：岔口上走最直的那一段。直接合并的话，每个掉头口都会把路切断，名字就写不下。"""
    parts = [shapely.get_coordinates(LINES[i]) for i in members]; ends = collections.defaultdict(list); out = []
    for i, p in enumerate(parts): ends[tuple(p[0])].append((i, False)); ends[tuple(p[-1])].append((i, True))
    used = [False] * len(parts)
    for i in sorted(range(len(parts)), key=lambda i: -len(parts[i])):
        if used[i]: continue
        used[i] = True; path = parts[i]
        for _ in (0, 1):
            while True:
                way = path[-1] - path[-2]; best = None
                for j, last in ends[tuple(path[-1])]:
                    if used[j]: continue
                    p = parts[j][::-1] if last else parts[j]; d = p[1] - p[0]; cos = (way @ d) / (math.hypot(*way) * math.hypot(*d) or 1)
                    if cos > 0.7 and (best is None or cos > best[0]): best = (cos, j, p)
                if best is None: break
                used[best[1]] = True; path = np.concatenate([path, best[2][1:]])
            path = path[::-1]
        out.append(path)
    return shapely.linestrings(np.concatenate(out), indices=np.repeat(np.arange(len(out)), [len(p) for p in out]))

BASES = merc(np.array([[u['lon'], u['lat']] for u in json.load(open(UNITS, encoding='utf8'))['units']]))
LINES, CHAINS = None, {}   # 现在做的这一块里的线；同名的路接好以后存着，几级地图共用
def spots(groups, zoom, room, number):
    """给每组路排字：[x, y, 角度或 None, 文字, 宽]，x、y 是 0～1 的墨卡托坐标。大路先排，同名的隔开一段才再写。"""
    size = 256 * 2 ** zoom; out = []; gap = 260 if number else 330; near = collections.defaultdict(list)
    apart = APART.get(zoom) if number else None; plates = collections.defaultdict(list)
    def crowded(x, y):
        a, b = int(x // apart), int(y // apart); return any((x - u) ** 2 + (y - v) ** 2 < apart ** 2 for i in (-1, 0, 1) for j in (-1, 0, 1) for u, v in plates[(a + i, b + j)])
    for (c, text), members in sorted(groups.items()):
        w = width(text) + (8 if number else 0); parts = CHAINS.get((c, text, number))
        if parts is None: parts = CHAINS.setdefault((c, text, number), chain(members))
        lengths = shapely.length(parts) * size
        for k in np.argsort(-lengths):
            total = lengths[k]; line = parts[k]
            if total < (40 if number else w * 1.1): break
            n = max(1, int(total // (gap * 1.25)))
            for i in range(n):
                for shift in (0, 30, -30, 60, -60, 100, -100, 140, -140):
                    s = (i + 0.5) / n * total + shift; turn = None
                    if number:
                        if not 0 <= s <= total: continue
                        x, y = shapely.get_coordinates(shapely.line_interpolate_point(line, s / size))[0] * size
                    else:
                        if s - w / 2 < 0 or s + w / 2 > total: continue
                        at = shapely.get_coordinates(shapely.line_interpolate_point(line, np.linspace(s - w / 2, s + w / 2, 7) / size)) * size
                        d = at[-1] - at[0]; span = math.hypot(*d)
                        # 字是直着写的：路太弯就换个地方
                        if span < w * 0.94 or (np.abs((at[:, 0] - at[0, 0]) * d[1] - (at[:, 1] - at[0, 1]) * d[0]) / span).max() > 3: continue
                        x, y = at.mean(0); turn = math.atan2(d[1], d[0]); turn = turn - math.copysign(math.pi, turn) if abs(turn) > math.pi / 2 else turn
                    if apart and crowded(x, y): continue
                    if any((x - a) ** 2 + (y - b) ** 2 < gap ** 2 for a, b in near[text]) or not room.take(room.cells(x, y, w + 6, 16 if number else 13, turn or 0)): continue
                    if apart: plates[(int(x // apart), int(y // apart))].append((x, y))
                    near[text].append((x, y)); out.append((x / size, y / size, turn, text, w)); break
    return out

def place(rows, zoom, town_list):
    """第 zoom 级要写的字：路牌、中文路名、英文路名。两种路名不会同时出现，各排各的。"""
    size = 256 * 2 ** zoom; room = Room(); sets = {'n': collections.defaultdict(list), 't': collections.defaultdict(list), 'e': collections.defaultdict(list)}
    for x, y in BASES: room.used |= room.cells(x * size, y * size, 26, 26)   # 基地图标的位置让出来
    for x, y, z, w, dotted in town_list:
        if z <= zoom: room.used |= room.cells(x * size + (w / 2 + 6 if dotted else 0), y * size, w + (12 if dotted else 0), 18)
    for i, (c, ref, name, en, line) in enumerate(rows):
        if c > STREET or len(line) < 2: continue
        if ref and c < len(NUMBER_FROM) and zoom >= NUMBER_FROM[c]: sets['n'][(c, ref)].append(i)
        if zoom >= NAME_FROM[c]:
            if name: sets['t'][(c, name)].append(i)
            if en: sets['e'][(c, en)].append(i)
    out = {'n': spots(sets['n'], zoom, room, True)}; taken = room.used
    for key in 'te': room.used = set(taken); out[key] = spots(sets[key], zoom, room, False)
    return out

def frame(z, cells, more):
    """这些格盖住的经纬度外框，四周多 more 度"""
    n = 2 ** z; xs, ys = zip(*cells); lat = lambda y: math.degrees(2 * math.atan(math.exp(math.pi * (1 - 2 * y / n))) - math.pi / 2)
    return min(xs) / n * 360 - 180 - more, lat(max(ys) + 1) - more, (max(xs) + 1) / n * 360 - 180 + more, lat(min(ys)) + more
def blocks():
    """一块一块地做，省内存：[哪一套, 读哪一片路（经纬度外框）, 写哪些格]。粗的一套八格见方一块，四周多读一些；细的一套里挨着的格子归成一块，台海一带自成一块。"""
    l, t, r, b = tiles(8, *THEATRE)
    for x in range(l, r, 8):
        for y in range(t, b, 8): group = {(i, j) for i in range(x, min(x + 8, r)) for j in range(y, min(y + 8, b))}; yield 8, frame(8, group, 0.3), group
    main, *rest = fine_areas(); cells = lambda a: {(x, y) for x in range(a[0], a[2]) for y in range(a[1], a[3])}; home = cells(main); left = set().union(*map(cells, rest)) - home; groups = []
    while left:
        todo = [left.pop()]; group = set(todo)
        while todo:
            x, y = todo.pop()
            for p in [(x + i, y + j) for i in (-1, 0, 1) for j in (-1, 0, 1)]:
                if p in left: left.remove(p); group.add(p); todo.append(p)
        groups.append(group)
    for g in [home] + sorted(groups, key=min): yield FINE, frame(FINE, g, 0.01), g

def build(z, box, only, town_list):
    """做一块，返回写了哪些文件。"""
    global LINES
    rows = load(box, z == 8); CHAINS.clear()
    if not rows: return {}
    LINES = lines_of(rows); zooms, classes, UNIT, fine = SETS[z]; n = 2 ** z; scale = n * UNIT; rim = UNIT * 3 // 512; files = collections.defaultdict(lambda: {'l': [[] for _ in range(RAMP + 1)], 'n': {}, 't': {}, 'e': {}})
    drop, boats = tidy(rows, 256 * 2 ** max(zooms[0], 11)); pick = [i for i, r in enumerate(rows) if r[0] in classes and i not in drop]
    for c in sorted(classes):
        lines = boats if c == FERRY else LINES[[i for i in pick if rows[i][0] == c]]
        if not len(lines): continue
        shapes = shapely.simplify(shapely.transform(lines, lambda p: p * scale), fine); tree = shapely.STRtree(shapes)
        for x, y in only:
            edge = (x * UNIT - rim, y * UNIT - rim, (x + 1) * UNIT + rim, (y + 1) * UNIT + rim); hit = tree.query(shapely.box(*edge))
            if not len(hit): continue
            cut = shapely.get_parts(shapely.clip_by_rect(shapes[hit], *edge)); cut = cut[(shapely.get_type_id(cut) == 1) & ~shapely.is_empty(cut)]
            if not len(cut): continue
            for line in shapely.get_parts(shapely.line_merge(shapely.multilinestrings(cut))):
                p = np.round(shapely.get_coordinates(line) - [x * UNIT, y * UNIT]).astype(int); p = p[np.r_[True, np.any(np.diff(p, axis=0) != 0, axis=1)]]
                # 太短的看不见，不要；门槛再高，没有街道的地方放到最大时，干道会断开一小截
                if len(p) < 2 or (z == 8 and np.abs(np.diff(p, axis=0)).sum() < 3): continue
                files[(x, y)]['l'][c].append(np.r_[p[:1], np.diff(p, axis=0)].ravel().tolist())
    marks = [r if r[0] in classes else (9, *r[1:]) for r in rows]
    for zoom in zooms:
        unit = UNIT / 512 / 2 ** (zoom - z - 1)   # 一个屏幕像素合几个单位
        for key, items in place(marks, zoom, town_list).items():
            for x, y, turn, text, w in items:
                # 没有街道的格子在 12 级以上接着用 11 级的字：伸进有街道的格子会被切掉半块，不要
                half = (w / 2 + 9) / 512
                if z == 8 and zoom == 11 and len({(int(x * 2 ** FINE + i), int(y * 2 ** FINE + j)) in fine_cells() for i in (-half, half) for j in (-half, half)}) > 1: continue
                # 跨在边上的字，两边的文件都要有；有一边不归这一块写，就不要这个字，免得只剩半个
                px, py, r = x * scale, y * scale, (w / 2 + 9) * unit; over = [(tx, ty) for tx in range(int((px - r) // UNIT), int((px + r) // UNIT) + 1) for ty in range(int((py - r) // UNIT), int((py + r) // UNIT) + 1)]
                if all(k in files for k in over):
                    for tx, ty in over: files[(tx, ty)][key].setdefault(str(zoom), []).append([round(px - tx * UNIT), round(py - ty * UNIT), text, *([] if turn is None else [round(turn * 100)])])
    sizes = {}
    for (x, y), body in files.items():
        path = f'{MAPS}/roads/{z}/{x % n}'; os.makedirs(path, exist_ok=True); text = json.dumps(body, ensure_ascii=False, separators=(',', ':')).encode(); open(f'{path}/{y}.json', 'wb').write(text); sizes[(x, y)] = len(text)
    return sizes

if __name__ == '__main__':
    t0 = time.time(); town_list = towns(); sizes = {8: {}, FINE: {}}
    for z in sizes: shutil.rmtree(f'{MAPS}/roads/{z}', ignore_errors=True)   # 范围变了以后，旧文件会多出来
    for z, box, only in blocks():
        t = time.time(); got = build(z, box, only, town_list); sizes[z] |= got
        if got: print(f'z{z}', [round(v, 1) for v in box], len(got), '个文件', round(sum(got.values()) / 1e6, 1), 'MB 最大', max(got.values(), default=0) // 1024, 'KB', round(time.time() - t), 's', flush=True)
    index = {}
    for z, have in sizes.items():
        xs, ys = [k[0] for k in have], [k[1] for k in have]; rows = []
        for l, t, r, b in [(min(xs), min(ys), max(xs) + 1, max(ys) + 1)] if z == 8 else fine_areas():
            bits = [(x, y) in have for y in range(t, b) for x in range(l, r)]; bits += [False] * (-len(bits) % 4)
            rows.append([l, t, r - l, b - t, ''.join(f'{sum(v << i for i, v in enumerate(bits[k:k + 4])):x}' for k in range(0, len(bits), 4))])
        index[z] = rows; print(f'z{z}: {len(have)} files, {sum(have.values()) / 1e6:.1f} MB, biggest {sorted((v, k) for k, v in have.items())[-5:]}, {time.time() - t0:.0f} s', flush=True)
    body = ',\n'.join(f'  {z}: {json.dumps(v)}' for z, v in index.items())
    open(f'{PUBLIC}/roads-index.js', 'w', encoding='utf8', newline='\n').write('// 有哪些道路文件：格式同 relief-index.js。由 scripts/maps/build_roads.py 生成，不要手改。\nexport const ROADS = {\n' + body + ',\n};\n')
