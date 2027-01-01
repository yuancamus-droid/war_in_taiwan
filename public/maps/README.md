# 地图图片和道路数据

由 `scripts/maps/` 的脚本生成，做法见那里的 README。转用这里的文件，要带上对应的署名和说明。

## 陆地图（relief）

- 岸线和河湖：© OpenStreetMap contributors（https://www.openstreetmap.org/copyright），ODbL 1.0。岸线用 osmdata.openstreetmap.de 的 land-polygons 和 simplified-land-polygons，河湖用 Geofabrik 的分区数据，都是 2027-01-01 前后的版本。没有下载 OpenStreetMap 数据的地方只有大湖，来自 Natural Earth。
- 台湾海峡一带（北纬 17.6～28.7 度、东经 115～128.7 度）放大后的高程：Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.
- 其余高程：SRTM、3DEP、GMTED2010（U.S. Geological Survey）和 ETOPO1（U.S. National Oceanic and Atmospheric Administration），取自 AWS 公开数据集 Terrain Tiles。原数据属美国政府作品，在美国不受版权保护。已改画成山影图。
- 远景底色：Made with Natural Earth.

## 卫星图（sat）

- 陆地和近岸：© ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium。Sentinel-2 全年影像的合成图，CC BY 4.0（https://creativecommons.org/licenses/by/4.0/）。已调色、缩放、裁切，近岸以外的海面换成按水深画的颜色，缺影像的地方（小岛、港口边上）涂成附近陆地的颜色。
- 永暑礁、渚碧礁、美济礁、永兴岛、东沙岛、威克岛、硫磺岛、迪戈加西亚、鱼山岛、长江口的东侧、黄河口、洋口港，以及台湾的海岸山脉和花莲以北的山地、兰屿、厦门大嶝岛（翔安机场）：Contains modified Copernicus Sentinel data (2019–2026)。取自 AWS 公开数据集 Sentinel-2 Cloud-Optimized GeoTIFFs，每处取几个晴天求中位数，再同样调色、缩放。
- 东亚、澳大利亚和各处基地以外的远景：NASA Earth Observatory 的 Blue Marble: Next Generation（2004 年 8 月），已调色。
- 海深：和上面“其余高程”同一份数据。

## 道路（roads）

© OpenStreetMap contributors（https://www.openstreetmap.org/copyright）。这个目录是从 OpenStreetMap 抽取、简化出来的数据库，按 Open Database License 1.0 提供：https://opendatacommons.org/licenses/odbl/1-0/

来源是 Geofabrik 的分区数据，2027-01-01 前后的版本；迪戈加西亚和东沙岛取自 Overpass API。台海两岸、各处基地和写了名字的城市周围有全部街道；东亚、东南亚、澳大利亚、新西兰和太平洋岛屿的别处只有主要道路、铁路和渡轮；东经 88 度以西、西伯利亚和美洲没有道路（迪戈加西亚和夏威夷除外）。
