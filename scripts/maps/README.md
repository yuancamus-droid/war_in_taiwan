# 地图是怎么做出来的

`public/maps/` 里的陆地图（`relief`）、卫星图（`sat`）、道路（`roads`），和 `public/` 里的三个索引（`relief-index.js`、`sat-index.js`、`roads-index.js`），都由这里的脚本生成。平时不用动；要换范围、改颜色、更新道路，或者增减了基地，才需要重做。

图片压不动，整套重画一次，仓库就永久多出约 1 GB（GitHub 建议不超过 5 GB）。尽量只重画受影响的那几级，全部画好、核对过再提交一次。

## 准备

- Python 3.12 以上，装 `numpy scipy pillow rasterio shapely pyogrio osmium`；Node 20 以上；curl。
- 一个放原始数据的目录，用环境变量 `OPEN` 指定，留 25 GB。内存至少空出 6 GB，几个脚本不要同时跑。
- 先手工放进去的几个文件（都不用账号）：
  - `land/simple.zip`、`land/full.zip`：<https://osmdata.openstreetmap.de/data/land-polygons.html> 的 simplified-land-polygons-complete-3857 和 land-polygons-split-4326。
  - `ne/NE1_HR_LC.tif`、`ne/lakes.zip`：<https://www.naturalearthdata.com/> 的 Natural Earth I（1:10m，大图）和 1:10m Lakes。

## 步骤

在本目录下执行，顺序不能换。下载好的文件和画好的图会跳过，中途断了、或者说有没做成的，再跑一次同一条命令；要重画，就先删掉旧图。只有道路每次全部重做。改了 `prepare_land.py` 里河湖的规则，5 级以上的陆地图要全部重画，核对脚本看不出哪几张是旧的。

| 命令 | 做什么 | 大约多久 |
| --- | --- | --- |
| `node fetch-osm.mjs` | 下载 OpenStreetMap 分区数据，抽出道路和水面 | 2 小时 |
| `python prepare_land.py` | 整理岸线和河湖 | 几分钟 |
| `node fetch-terr.mjs` | 下载高程 | 20 分钟 |
| `python build_relief.py` | 画陆地图 | 30 分钟 |
| `python build_roads.py` | 切道路、排路名 | 30 分钟 |
| `python fetch_sat.py` | 下载缩略影像、几处缺影像的地方的晴天影像和 NASA 远景图 | 15 分钟 |
| `python build_sat.py` | 画卫星图，江河照画好的陆地图认；近处的影像现取现用，要取几十 GB | 3 小时 |
| `python verify_tiles.py`、`python check_land.py` | 核对索引和文件；该有陆地的地方有没有画，有没有漏了高程画成平地的（东亚以外大多认不出来） | 几分钟 |

`check_land.py` 会在第 10、11 级各报一张“不对”（1086/450、2173/900）：是檀香山岸边的一小角，不用管。

做多大范围写在 `build_relief.py` 开头（`COVER`、`CITIES`），三套图共用；基地取自 `config/units.json`，城市取自 `public/labels-data.js`。增减了基地、城市，或者改了 `CITIES`：先删 `land/far.pkl` 和当地的 `osm/<名字>.pkl`（这两样是按当时的名单裁的），再从第一步跑起。要扩台海这一块（`NEAR`、`CORE`），还得一起改 `build_roads.py` 的 `BOX`、`prepare_land.py` 里 `near` 的范围、`build_relief.py` 的 `missing()` 里 GLO-30 的范围，并删掉 `land/near.pkl` 和当地的 `osm/<名字>.pkl`。

卫星图用的 2021 年合成影像缺了几处（多是小岛），另取几个晴天的影像补上，名单在 `s2.py` 的 `ISLANDS`；有残云的几处和 2021 年以后才填出来的厦门翔安机场在 `CLOUDY`，只换陆地，海面不动。要加一处，照着写一行，再跑 `fetch_sat.py`，删掉那一带的旧图重画。`s2-cells.json` 是合成影像的文件清单（一度一格，数字是字节数），清单里没有的格子整格是海或者缺影像。

免费的 Cloudflare Pages 一个站点最多两万个文件。加范围之前先算一下还剩多少。

## 小岛的颜色和内陆的水色

- `fill_coast.py` 找出岸线上没有颜色的小岛和新填的陆地，列出要往 `public/islets.js` 里补的圆。
- `circle_check.py <各国边界>` 核对每个圆离哪个国家最近，防止涂错颜色；边界用 Natural Earth 的 `ne_10m_admin_0_countries.geojson`。现有的圆会列出 55 个“可疑”，都核对过：马祖、乌坵、东沙和金门西边、南边的小岛离大陆更近，大陆的小嶝、角屿离金门更近，韩国江华郡西边的两个小岛离朝鲜更近，南沙的岛礁和威克岛在这份边界里不算在哪一方名下。只用看新出现的。
- `inland.py` 往 `public/depth-tints.json` 里加一块“内陆”，江河从陆地图里透出来时才有颜色。
