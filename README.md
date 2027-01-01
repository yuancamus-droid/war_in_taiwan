# 台海态势地图

聚合公开新闻，在地图上展示台海周边的军事相关事件和常驻基地，并定时自动更新。

## 运行

需要 Node.js 20 或更高版本。

```powershell
npm install
npm start
```

然后在浏览器打开 <http://127.0.0.1:5173>。

| 命令 | 作用 |
| --- | --- |
| `npm start` | 启动服务器 |
| `npm run dev` | 启动服务器，修改服务端代码后自动重启 |
| `npm test` | 运行单元测试 |
| `npm run probe` | 逐个探测信息源是否可用，结果写入 `data/cache/probe-report.json` |
| `npm run check-units` | 对照英文维基百科的坐标核对单位清单，摘要写入 `data/cache/units-check.log` |

可用环境变量。可以写在项目根目录的 `.env` 文件里（模板见 `.env.example`），也可以在系统环境中设置；两边都有时以系统环境为准。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `5173` | 监听端口 |
| `HOST` | `127.0.0.1` | 监听地址；设为 `0.0.0.0` 可让局域网内其他设备访问 |
| `UPDATE_HOURS` | `12` | 更新间隔（小时），最小 1。新闻每更新一次，AI 态势分析随之运行一次；默认每天两次 |
| `ANTHROPIC_API_KEY` | 无 | Claude API 密钥。设置后才启用 AI 态势分析，见下文 |
| `ANALYSIS_MODEL` | `claude-opus-5-6` | AI 态势分析使用的模型 |
| `PUBLIC_DIR` | `public` | 网页文件所在目录 |
| `CONFIG_DIR` | `config` | 配置文件所在目录 |
| `DATA_DIR` | `data/cache` | 缓存文件所在目录 |

## 免费部署（GitHub Actions + Cloudflare Pages）

一步一步的操作说明见 [DEPLOY.md](DEPLOY.md)。

不需要常开的服务器。`.github/workflows/update.yml` 每 12 小时在 GitHub 上运行一次：

```powershell
node server.js --snapshot dist
```

这条命令抓一轮新闻、做一次 AI 态势分析，把整个站点（页面、Leaflet、`state.json`、安全响应头 `_headers`）写进 `dist/` 后退出，
随后由 wrangler 上传到 Cloudflare Pages。同一条命令也可以在自己的电脑上用任务计划运行。

- 第一次：在 GitHub 的 Actions 页面手动运行 `update`，勾选"创建 Pages 项目"。之后不用再勾。
- 需要三个仓库密钥：`ANTHROPIC_API_KEY`（不设则不做 AI 分析）、`CLOUDFLARE_API_TOKEN`（权限：Account / Cloudflare Pages / Edit）、`CLOUDFLARE_ACCOUNT_ID`。
- 更新频率改 `update.yml` 里的 `cron`，并把同一文件里的 `UPDATE_HOURS` 改成相同的间隔。每次运行调用一次 Claude API。
- 修改 `config/` 或页面后，要等下一次定时运行才生效；也可以在 GitHub 的 Actions 页面手动运行 `update`。
- 没有任何信息源抓到内容，或 `config/` 里的 JSON 写错时，这次运行失败、不上传，线上保留上一版。
- 与本地服务器的差别：没有"全部失败 15 分钟后重试"和"分析失败 1 小时后重试"，都等下一次定时运行。
- GitHub 的定时任务可能延迟，偶尔会漏掉一次；数据超过两个半周期没更新时，页面顶部会提示停更，AI 标绘不再显示。
- 公开仓库连续 60 天没有活动，GitHub 会停用定时任务。`update.yml` 的最后一步每次定时运行都重新启用自己来避免这一点（社区做法，官方没有保证）；
  如果站点停更了，到 Actions 页面看 `update` 是否被停用，点 Enable workflow 恢复。
- `probe.yml` 是手动运行的探测：看 GitHub 的机器能抓到哪些信息源。

## 语言

界面支持中文和英文，点页面右上角的按钮切换，选择会记在浏览器里。也可以用网址指定：`/?lang=en` 或 `/?lang=zh`。

界面文字、事件类别、地名和单位名都有两种语言。**新闻标题和摘要保留原文，不做翻译。**
界面文字在 `public/i18n-zh.js` 和 `public/i18n-en.js`，两个文件的键必须一致（`npm test` 会检查）。

## 工作方式

1. 服务器每隔 `UPDATE_HOURS` 小时（默认 12 小时，即每天两次）抓取 `config/sources.json` 里的全部信息源（RSS / Atom / GDELT）。
   页面上没有手动刷新按钮；整轮抓取全部失败时，15 分钟后重试。
2. 每条报道按标题里的关键词归类（交火、导弹、封锁、演习、空中活动、海上活动等），与台海军事态势无关的直接丢弃。
3. 用地名词典（`src/places.js`）把报道定位到地图上；标题相同的报道合并为一条。
4. 结果缓存到 `data/cache/state.json`。更新时间以上次抓取为准：重启服务器不会额外抓取，到了预定时间才更新。
5. 设置了 API 密钥时，每次新闻更新后立刻用最新报道做一次 AI 态势分析，战线随之更新。
6. 页面每 30 秒读取一次当前快照 `/state.json`（只是读取，不触发抓取）。网站名称旁边写着上次更新的时间，电脑上还写着下次更新的时间。

某个信息源抓取失败时，它上一轮的事件会保留；左侧栏最下面的“信息源”里，那一行会用品红字写着“失败”，鼠标停在上面能看到原因。

## 自定义

- **信息源**：编辑 `config/sources.json`，`type` 为 `rss`（同时支持 Atom）或 `gdelt`。下一轮抓取生效。
- **单位**：编辑 `config/units.json`，保存后刷新页面即可，无需重启。`faction` 可以是 `pla`（解放军）、`roc`（台军）、`us`（美军）、`jp`（自卫队）、`kr`（韩军）、`ph`（菲军）、`au`（澳军）。`type` 可以是 `naval`（军港）、`air`（机场）、`ground`（地面部队）、`hq`（指挥机关）、`missile`（导弹部队）。
  每条可以加 `"wiki": "英文维基百科条目名"`，改完后运行 `npm run check-units` 核对坐标。
  街道和清楚的影像只做到现有基地和城市的周围。新基地不在这些范围里时标记照常显示，但放大后只有主要道路、影像也糊；要补得重做地图，见 [scripts/maps/README.md](scripts/maps/README.md)。
- **地名**：在 `src/places.js` 里增加条目，需要重启。
- **归类规则**：在 `src/classify.js` 的 `RULES` 里调整关键词，需要重启。

`config/` 下的 JSON 写错时（比如少了一个逗号），服务器会沿用上一次读取成功的内容，并在页面顶部提示是哪个文件出错。

## AI 态势分析（自动标绘战线）

新闻抓取本身不消耗任何 API 额度。只有这一项功能会调用付费接口，而且**默认关闭**：没有设置 `ANTHROPIC_API_KEY` 时不会发出任何请求。

启用方法：把密钥写进项目根目录的 `.env` 文件，然后重启服务器。

```powershell
Copy-Item .env.example .env   # 已经有 .env 就跳过这一步
notepad .env                  # 在 ANTHROPIC_API_KEY= 后面填上密钥，保存
npm start
```

`.env` 已列入 `.gitignore`，不会被提交；它在项目根目录，不会被网页访问到。密钥只在服务器端使用，不会写进日志、缓存文件或发给浏览器。
启动日志会列出从 `.env` 采用了哪些变量（只有名字，没有值）。修改 `.env` 后要重启服务器才生效。

启用后，新闻每更新一次（默认每天两次），服务器就把最近 72 小时的报道标题和摘要发给 Claude，请它判断能否画出战线、推进方向、占领区或其他区域。
战线的更新频率与新闻完全一致，不需要单独设置。

- **宁缺毋滥**：提示词要求没有明确的交战、登陆或封锁报道时返回空。平时地图上不会出现 AI 标绘，只有一段文字概述。
- **必须有依据**：每条标绘要引用具体报道，战线和占领区至少两条。引用了不存在的报道、坐标落在战区之外的，程序直接丢弃。
- **分开标注**：AI 标绘的名称前带 "AI"，点开后列出可信度和所依据的报道链接。可信度分高、中、低三档，越低画得越淡、越断续（占领区只变淡）。
- **会过期**：超过两个周期没有成功更新时，旧的 AI 标绘不再显示。

费用控制：

- 每份新闻只分析一次。已分析的新闻记在 `data/cache/analysis.json` 里，重启服务器不会重复调用。
- 页面上没有任何能触发抓取或分析的按钮，访客无法让您多花钱。
- 调用失败时，如果请求没有到达模型（网络不通、密钥无效），一小时后用同一份新闻重试；其他情况等下一次新闻更新。
- 无论什么情况，两次调用之间至少间隔半小时。
- 每次调用的 token 用量会写进服务器日志。建议另外在 Claude Console 里设置月度消费上限。
- 调整频率用 `UPDATE_HOURS`（新闻和分析一起变），换更便宜的模型用 `ANALYSIS_MODEL`（例如 `claude-sonnet-5-6`）。
- 参考：2026 年 12 月 29 日实测一次分析约 0.03 美元（33 条报道，没有画出标绘）；每天两次约合每月 1.9 美元。战时报道增多、画出标绘时会更贵。

**局限**：模型只看得到标题和简短摘要，看不到正文、地图或卫星图。它画出的是"报道所说的大致位置"，不是经过核实的战线，可能出错，也可能被不实报道误导。

## 手工标绘

AI 标绘之外，维护者可以把战线、推进方向、占领区或其他区域（例如封锁区）手工填写在 `config/overlays.json` 里，保存后 30 秒内出现在所有打开的页面上。默认是空的。手工标绘和 AI 标绘会同时显示。

```json
{
  "overlays": [
    {
      "id": "front-north",
      "kind": "front",
      "faction": "pla",
      "name": "北部战线",
      "nameEn": "Northern front",
      "note": "说明文字，可省略",
      "noteEn": "Optional note",
      "asOf": "2027-01-01T08:00:00+08:00",
      "source": "依据的来源名称",
      "sourceUrl": "https://example.com/report",
      "points": [[25.10, 121.05], [24.98, 121.20], [24.82, 121.12]]
    }
  ]
}
```

- `kind`：`front`（战线，实线）、`advance`（推进方向，虚线加箭头，箭头在最后一个点）、`held`（占领区，多边形，里面的陆地换成占领方的颜色）、`zone`（其他区域，多边形）。
- `points`：`[纬度, 经度]` 数组。线至少 2 个点，占领区和区域至少 3 个点。可以在 Google 地图上右键取坐标。
- `faction`：`pla`、`roc`、`us`、`jp`，决定颜色。占领区必须写；其他的可以省略，省略时为墨黑色。
- `asOf`：这条标绘反映的是什么时候的情况。战线过时很快，弹窗里会突出显示这个时间，建议每条都填。
- 格式不对的条目（例如占领区没写 `faction`）会被直接忽略，不报错，也不影响其他条目。

## 捐款入口

页面最顶部有一条赞助提示，里面的"赞助本站"按钮始终显示。
在 `config/site.json` 里把 `donation.enabled` 设为 `true` 并填写至少一种收款方式后，点开按钮会显示收款信息；
没有填写时，弹窗只说明"赞助渠道还没有开通"，不显示任何收款信息。

```json
{
  "donation": {
    "enabled": true,
    "message": "中文说明，可省略",
    "messageEn": "English message, optional",
    "methods": [
      { "type": "link", "label": "平台名称", "labelEn": "Platform name", "value": "https://example.com/your-page" },
      { "type": "address", "label": "账号或地址", "value": "这里的文字可以一键复制", "note": "备注", "noteEn": "Note" },
      { "type": "qr", "label": "收款码", "value": "/donate/your-qr.png" }
    ]
  }
}
```

- `link` 只接受 `https://` 链接；`qr` 的图片要放在 `public/donate/` 目录下。
- 本站只展示您填写的收款方式，不经手任何款项，也不记录谁捐了款。
- 公开募捐在不少地区有法律要求，与战争相关的募捐还可能被支付平台限制，上线前请自行确认。

## 局限

- **事件未经核实。** 归类和定位都是程序按关键词自动完成的，会有误判：评论文章可能被当成事件，
  标题里顺带提到的地名可能被当成发生地。请以原始报道和官方发布为准。
- **位置是近似的。** 标记放在报道提及地点的大致坐标上；虚线圆圈表示一片海空域，不是确切位置。
  大约一半的报道没有提到可识别的地名，只出现在列表里，不上地图。
- **单位不是实时位置。** 没有公开的部队实时位置数据源。“军事基地”一栏是手工整理的常驻基地与驻地，坐标为近似值。
  多数机场和军港已用 `npm run check-units` 对照英文维基百科的坐标核对过；集团军、火箭军旅和指挥机关只标在所在城市，
  核对的也只是城市的位置；还有一部分条目在维基百科上找不到坐标，没有核对。具体哪些见 `data/cache/units-check.log`。
- **海峡中线仅为示意**，按两个端点近似画出。
- **势力着色仅为示意。** 陆地按实际控制方上色，不代表对主权归属的立场。地图左上角的“色块”按钮可以关掉整块的颜色：只沿海岸留一圈细边（卫星图上陆地边界也有），再放大细边也没有了。
  边界数据来自 Natural Earth 1:10m，经过简化，存放在 `public/territories.json`，用 `npm run build-territories` 重新生成。数据里漏掉的一部分小岛由 `public/islets.js` 用圆补上。
  只给收录了基地的七方着色，其他国家在色块打开时是灰白色；美国只画了夏威夷、关岛和北马里亚纳。
  西沙各岛，和南沙的永暑礁、渚碧礁、美济礁、太平岛、中业岛，也按实际控制方着色。钓鱼岛一带是有意不着色的，`npm test` 会检查；此外仍有一些小岛没有颜色。
- **底图是自带的图片**，在 `public/maps/`，约 1 GB，不依赖地图服务，也不用账号。地形图最大放到 14 级，卫星图 15 级（10 米一个像素），看得清街区和跑道，看不清单栋房子。
  卫星图是 2021 年的影像，不会自动更新。台海两岸、各处基地和写了名字的城市周围有街道和清楚的影像；东亚、东南亚、澳大利亚、新西兰和太平洋岛屿的别处只有主要道路和江河；
  东经 88 度以西、西伯利亚和美洲只有山影、岸线和大湖。重新生成的方法见 [scripts/maps/README.md](scripts/maps/README.md)。
- **信息源取决于网络环境。** 开发时 GDELT 在本机网络下连接超时，其余 9 个信息源可用。
- 事件只保留最近 72 小时、最多 400 条，没有历史回放。

## 数据和字体的来源

- 地图：来自 OpenStreetMap、Copernicus DEM、ESA WorldCover、NASA、Natural Earth 等公开数据，各部分的来源、许可和署名见 [public/maps/README.md](public/maps/README.md)。地图下沿和页面"说明"里的署名是许可要求的，不能删。
- 势力边界：Natural Earth 1:10m（公有领域）；`public/islets.js` 里注明的那些圆，按 © OpenStreetMap contributors 的岸线推算（ODbL 1.0）。
- 海面深浅：NOAA ETOPO1（公有领域），经过简化，不可用于航行；其中"内陆"那一块按 © OpenStreetMap contributors 的岸线推算（ODbL 1.0）。
- 小城镇的名称和位置：GeoNames（CC BY 4.0），有删减。
- 字体：朱雀仿宋、思源宋体、Routed Gothic，都是 SIL OFL 1.1 许可，文件和许可证在 `public/fonts/`。
  前两种只含标题和海域名现在用到的字；改标题或加海域名之后，缺的字会显示成系统字体。

## 目录结构

```
server.js            HTTP 服务器：静态文件 + /state.json；加 --snapshot 时生成静态站点后退出
src/rss.js           RSS / Atom 解析
src/fetcher.js       抓取信息源
src/classify.js      关键词归类
src/places.js        地名数据
src/gazetteer.js     地名匹配
src/aggregator.js    定时抓取、去重、缓存
src/siteconfig.js    校验手工维护的配置（单位、标绘、捐款）
src/analysis.js      AI 态势分析：构造请求、校验模型返回的标绘
src/analyst.js       AI 态势分析：调度、调用 Claude API、缓存
config/sources.json  信息源
config/units.json    单位
config/overlays.json 战线与态势标绘
config/site.json     捐款设置
public/              前端页面（i18n*.js 为界面文字，map.js 为地图，basemap.js、tiles.js、roads.js、depths.js 为底图，
                     territories.*、islets.js 为势力着色，labels*.js、small-towns.js 为地名，overlays.js 为标绘图层，donate.js 为捐款弹窗）
public/maps/         陆地图、卫星图和道路；*-index.js 记着有哪些图
scripts/maps/        生成这些地图的脚本，平时不用动
test/                单元测试
```
