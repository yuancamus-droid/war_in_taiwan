# 部署手顺书

把台海态势地图免费部署到公网：GitHub Actions 每 12 小时抓一轮新闻、做一次 AI 态势分析，生成静态站点，上传到 Cloudflare Pages。

写于 2026-12-29，各步骤对照过当时的官方文档，但写的时候还没有实际部署过。界面文字以英文界面为准；网站改版后按钮的位置和名字可能不同，这种地方都给了直达链接。

## 当前进度（2026-12-29）

- 代码和两个工作流已推送到仓库的 `main` 分支。
- **第 1 步已完成。** 2026-12-29 在 GitHub 上运行 `probe`：10 个信息源通了 9 个，只有 `gdelt` 连接超时。可以继续。
- **下一步从第 2 步开始**，按顺序做到第 6 步即可。
- 2027-01-01 网站改版，地图改成自带的图片（约 1 GB，在仓库里），不用另开地图服务的账号。第一次上传因此会久一些。
- 厦门高崎机场 2027-01-21 停用，改用翔安机场。上线时如果已经过了那天，先把 `public/small-towns.js` 里"高崎机场"那一条删掉。
- 第 4 步完成之前，`update` 的定时运行会打红叉，属于正常情况，不产生任何费用。
- 本机如果还开着改动之前启动的服务器，需要重启一次（在它的窗口按 Ctrl+C，再运行 `npm start`），否则本地页面会显示"连接中断"。

## 总览

| 步骤 | 在哪里做 | 大约用时 |
| --- | --- | --- |
| 1. 探测信息源 | GitHub | 5 分钟 |
| 2. 准备 Cloudflare 账号、账号 ID 和令牌 | Cloudflare | 10 分钟 |
| 3. 把两个 Cloudflare 密钥存进仓库 | GitHub | 3 分钟 |
| 4. 第一次部署 | GitHub | 10～30 分钟（估计） |
| 5. 核对网站 | 浏览器、Cloudflare | 5 分钟 |
| 6. 开启 AI 态势分析 | Claude Console、GitHub | 10 分钟 |

费用：GitHub 公开仓库的 Actions 和 Cloudflare Pages 的静态托管都免费。只有 AI 态势分析按次收费（第 6 步），不做第 6 步就是零费用。

在第 4 步完成之前，定时任务每天会失败两次（UTC 01:17 和 13:17）。这是正常的，做完第 4 步就不再出现。

**运行有没有失败，以仓库 Actions 页面上的记录为准，不要指望邮件。** GitHub 只在账号的通知设置里为 Actions 选了邮件时才发失败邮件。想收邮件：点 GitHub 右上角的收件箱图标 → 左侧 **Manage notifications** → **Notification settings** → **System** 下面的 **Actions** 下拉框，选 **Email** 和 **Only notify for failed workflows**，点 **Save**。

## 第 1 步：探测信息源

目的：确认 GitHub 的机器能抓到新闻。它们的 IP 和您家里的不一样，个别信息源可能拒绝。

前提：用仓库所有者的账号登录 GitHub。如果 **Actions** 页左侧看不到 **probe** 和 **update**，说明代码还没有推送到 `main` 分支。

1. 打开 <https://github.com/yuancamus-droid/war_in_taiwan>，点顶部的 **Actions**。
2. 左侧列表点 **probe**。
3. 右侧点 **Run workflow**，在弹出的小窗里再点绿色的 **Run workflow**。
4. 等十几秒刷新页面，点进新出现的那次运行，在 **Jobs** 下面点 **probe**，展开 **探测信息源** 这一步。
5. 看每个信息源那一行是 `OK` 还是 `FAIL`。

判断：

- 10 个里有 6 个以上 `OK`：继续第 2 步。`gdelt` 失败很常见，不影响。
- 隔几个小时再跑一两次更可靠，因为每次运行的 IP 不同。
- 大部分都是 `FAIL`：不要继续，改用文末的"退路"。

## 第 2 步：准备 Cloudflare

### 2.1 注册

打开 <https://dash.cloudflare.com/sign-up>，填 **Email** 和 **Password**，点 **Create Account**，然后到邮箱里点 Cloudflare 发来的验证链接（找不到就看垃圾邮件箱）。

- 邮箱必须是能长期收信的地址：验证邮件、用量通知和找回账号都发到这里。
- 注册过程没有"选方案"这一步，账号默认就是免费的，不需要绑定域名。注册后如果出现添加域名之类的引导，不用做。

建议顺手改掉账号名。账号名默认是"您的邮箱's Account"，部署出错时它有可能被打印到公开的 Actions 日志里。打开 <https://dash.cloudflare.com/?to=/:account/configurations>，在 **Account Name** 处点 **Change Name**，填一个不含邮箱的名字，点 **Save**。

### 2.2 记下账号 ID（Account ID）

1. 打开 <https://dash.cloudflare.com/?to=/:account/workers-and-pages>，这是 **Workers & Pages** 页面。
2. 在页面上找到 **Account Details** 一栏，点 **Account ID** 旁边的复制按钮，先贴到记事本里。它是一长串字母和数字。
3. 如果找不到 **Account Details**：点 **Search**（或按 Ctrl+K），输入 `Copy account ID`，选中出现的那一项，账号 ID 就复制好了。

### 2.3 创建 API 令牌

Cloudflare 正在更换这个界面，下面先写新版，再写旧版，您看到的是哪个就照哪个做。两种做法的结果相同：一个只有 **Cloudflare Pages** / **Edit** 一项权限的令牌。

新版界面：

1. 打开 <https://dash.cloudflare.com/profile/api-tokens>。如果没有到令牌页面：点右上角的头像图标 → **Settings** → **User settings** → **API credentials** → **API tokens**。
2. 点 **Create token**。
3. 令牌名称填 `war-in-taiwan-deploy`。
4. 在 **Policies** 下点 **Start from scratch**，再点 **Start with an Account policy**，范围选您自己的这个账号。
5. 在权限列表里找到 **Cloudflare Pages**，访问级别选 **Edit**。只要这一项权限，不要加别的。
6. **Token expiration** 选 **No expiration**（选了期限的话，到期后部署会失败）；**Client IP address filtering** 不要填。
7. 点 **Continue to summary**，核对后点 **Create token**。
8. 页面上显示的令牌只出现这一次。复制下来，贴到记事本里。

旧版界面（页面最下面有 **Create Custom Token** 一行）：

1. 点 **Create Token**，拉到最下面，在 **Create Custom Token** 一行点 **Get started**。
2. **Token name** 填 `war-in-taiwan-deploy`。
3. **Permissions** 一行的三个下拉框依次选 **Account**、**Cloudflare Pages**、**Edit**。
4. 其余保持默认，点 **Continue to summary**，再点 **Create Token**，复制显示出来的令牌。

这个令牌只能改动 Pages 项目。万一泄露：回到令牌页面，点该令牌右侧的三点图标 → **Roll** → **Confirm**，旧令牌立刻作废，页面显示一个权限相同的新令牌；把新令牌按第 3 步覆盖 `CLOUDFLARE_API_TOKEN`。

## 第 3 步：把密钥存进 GitHub 仓库

1. 打开仓库页面，点顶部的 **Settings**。
2. 左侧点 **Secrets and variables**，再点 **Actions**，确认停在 **Secrets** 标签页（不是 **Variables**）。
3. 点 **New repository secret**。
4. **Name** 填 `CLOUDFLARE_API_TOKEN`，**Secret** 贴上 2.3 的令牌，点 **Add secret**。
5. 再点一次 **New repository secret**，**Name** 填 `CLOUDFLARE_ACCOUNT_ID`，**Secret** 贴上 2.2 的账号 ID，点 **Add secret**。

这时先不要添加 `ANTHROPIC_API_KEY`，等第 4、5 步确认网站正常之后再按第 6 步添加；这样调试部署期间不会产生 API 费用。

名字必须一字不差。粘贴时不要带上空格或换行。存进去之后看不到内容，只能覆盖或删除。做完后可以把记事本里的那两段删掉。

## 第 4 步：第一次部署

1. 仓库页面点 **Actions**，左侧点 **update**。
2. 点 **Run workflow**。
3. 勾选"第一次运行时勾选：先在 Cloudflare 上创建 Pages 项目"。
4. 点绿色的 **Run workflow**。
5. 等它跑完。第一次要上传约 1 GB 的地图图片，要多久还没有试过，可能要十几分钟或更久；以后每次只传有变化的文件，几分钟就完。运行前面出现绿色对勾就是成功。

**这个勾只在第一次勾。** 只要某次运行里 **创建 Pages 项目** 这一步已经是绿勾，项目就建好了，哪怕后面的步骤失败，之后也都不要再勾，否则会因为项目已经存在而失败。

失败时点进那次运行，在 **Jobs** 下面点 **update**，看是哪一步打了红叉（失败的那一步会自动展开），对照文末的"出了问题"。

## 第 5 步：核对网站

1. 打开 Cloudflare 后台的 **Workers & Pages**（<https://dash.cloudflare.com/?to=/:account/workers-and-pages>），点项目 **war-in-taiwan**。
2. 页面上有网站地址，通常是 <https://war-in-taiwan.pages.dev>。如果这个名字已被别人占用，Cloudflare 会在后面加几个随机字符，以后台显示的为准。后台找不到的话，回到第 4 步那次运行的日志，展开 **创建 Pages 项目** 这一步，`It will be available at` 后面的就是网站地址。
3. 在 **Deployments** 里确认最新一次部署属于 **Production**（生产），不是 Preview（预览）。
4. 用浏览器打开网站地址，核对：
   - 地图和事件列表都显示出来了：电脑上列表在右侧，手机上在地图下面。左侧栏只有窗口宽于 1400 像素时才一直露着，窄一些的窗口和手机上要点右上角的"筛选"打开。
   - 网站名称旁边或下面写着"信息源 N/10 可用"和"更新于 时:分（刚刚）"或"（几分钟前）"。电脑上还有"下次更新 …"，是按这次生成时间加 12 小时估算的，手动运行后会和实际的定时时间不一致，不用管。
   - 左侧栏"图例"一栏最后写着"目前没有战线、占领区等标绘。"；事件列表最上面的"AI 态势概述"里写着"AI 态势分析未启用。"（第 6 步之后才会启用）。
   - 点右上角的语言按钮能切换中英文。

如果第 3 项是 Preview，网站地址上不会有内容，见文末"出了问题"。

到这里网站已经上线，并且每 12 小时自动更新一次。

## 第 6 步：开启 AI 态势分析

这一步开始产生费用：每次更新调用一次 Claude API。2026-12-29 实测平时一次约 0.03 美元，每天两次约合每月 1.9 美元；战时报道增多、画出战线时会更贵。

### 6.1 确认账号里有余额

Claude API 是预付费的，余额为零时密钥不能用。

1. 登录 Claude Console：<https://platform.claude.com>。
2. 打开 **Billing** 页：<https://platform.claude.com/spending/billing>。
3. 余额为零的话点 **Buy credits**，填金额并确认。

余额用完后 AI 分析会停，新闻部分不受影响；回到这一页再买即可。

### 6.2 设置月度消费上限

1. 打开 **Spend limits** 页：<https://platform.claude.com/spending/spend-limits>。
2. 在组织的 **Monthly spend limit** 旁边点 **Set limit**（以前设过的话这个按钮叫 **Adjust limit**），填一个您能接受的每月上限，比如 10 美元，确认。不要设在 **Workspace limits** 那一栏。

### 6.3 创建密钥

1. 打开 **API keys** 页：<https://platform.claude.com/keys/api-keys>。
2. 点 **Create key**。如果弹窗先列出几种接入方式，点 **Somewhere else**。
3. 填写：
   - 名字：`war-in-taiwan-site`。
   - **Expires**：选 **Never**。选了期限的话，到期后网站的 AI 分析会停掉。
   - **Linked account**：选带 **(you)** 的您自己的名字。
   - **Scope**：选一个工作区（没有另建过工作区就选默认的那个）。**不要选 Organization**，否则请求会被拒绝。
4. 确认创建，复制显示出来的密钥。它只显示这一次。

建议网站单独用一把密钥，不要和本机 `.env` 里的共用，这样以后可以单独作废。

### 6.4 存进仓库并运行一次

发给 AI 的提示词在 2026 年 12 月 31 日加了"占领区"，还没有在真的模型上试过。第一次启用之前，先请 Claude Code 用模拟的战时报道试一次：用 `src/analyst.js` 的 `createAnalyst` 发请求，缓存文件另指一处，不要启动 `server.js`。试一次要付一次分析的钱。

1. 按第 3 步的方法新建一个仓库密钥：**Name** 填 `ANTHROPIC_API_KEY`，**Secret** 贴上密钥。
2. **Actions** → **update** → **Run workflow**，这次**不要勾选**，直接点绿色按钮。
3. 运行成功后刷新网站，事件列表最上面的"AI 态势概述"里应有一段文字。点"展开全文"，文字下面写着"AI 态势分析更新于 刚刚…"（文字短、没有这个按钮时，这一句直接露着）。

如果显示的是"最近一次 AI 态势分析失败，稍后会重试。"，多半是密钥贴错了：重新覆盖 `ANTHROPIC_API_KEY`，然后等这次失败满 1 小时再手动运行一次，或者等下一次定时运行。1 小时内再手动运行不会重新分析。

平时没有交战、登陆或封锁的报道时，地图上不会出现 AI 画的战线，只有文字概述，这是正常的。

想关掉 AI 分析：在 **Settings** → **Secrets and variables** → **Actions** 里删除 `ANTHROPIC_API_KEY`。

## 之后的日常操作

### 自动更新的时间

每天 UTC 01:17 和 13:17 各一次（东八区 09:17 和 21:17，东九区 10:17 和 22:17）。GitHub 的定时任务经常晚几分钟到几十分钟，偶尔会漏掉一次。

### 立刻更新一次

**Actions** → **update** → **Run workflow**（不勾选）。

- 距上次 AI 分析超过 30 分钟时，这会多调用一次 Claude API；不到 30 分钟时只更新新闻，沿用上一次的分析。
- 上一次分析失败（密钥无效、余额不足、达到上限）后的 1 小时内，手动运行不会重新分析。

### 改单位、手工战线、捐款设置或信息源

编辑 `config/` 下对应的文件，提交并推送到 `main`。改动要等下一次定时运行才出现在网站上；想马上生效就手动更新一次。

JSON 写错时，那次运行会失败（Actions 页面上打红叉），日志里写着"配置文件有误"和文件名。网站保留上一版，不会坏掉。

新基地如果不在现有基地和城市的周围，那一带放大后只有主要道路、影像也糊；要补得重做地图，见 [scripts/maps/README.md](scripts/maps/README.md)。

### 改更新频率

编辑 `.github/workflows/update.yml`，两处要一起改：

- `cron: '17 1,13 * * *'`：运行时间（UTC）。例如每 6 小时一次写成 `'17 1,7,13,19 * * *'`。
- `UPDATE_HOURS: 12`：两次运行之间的小时数，例如 `6`。最小是 1。

每次运行调用一次 Claude API，费用按次数增长。建议不要超过每 2 小时一次。

### 换便宜一些的模型

在 `update.yml` 里找到 `UPDATE_HOURS: 12` 那一行，它的下一行是 `ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}`。在这一行下面加一行，前面的空格数与这两行完全相同（10 个空格，不要用 Tab）：

```yaml
          ANALYSIS_MODEL: claude-sonnet-5-6
```

注意不是文件开头注释里提到 `ANTHROPIC_API_KEY` 的那一行。

### 绑定自己的域名（可选）

Cloudflare 后台 → **Workers & Pages** → **war-in-taiwan** → **Custom domains** → **Set up a custom domain**，按提示操作。域名要另外购买。

### 暂停、恢复和回到上一版

- 暂停自动更新：**Actions** → 左侧点 **update** → 右上角 **…** → **Disable workflow**。网站保持最后一版。
- 恢复：**Actions** → 左侧点 **update** → 点页面上的 **Enable workflow**。
- 回到上一版：先暂停自动更新，否则下一次定时运行会再发布一个新版本，把回滚盖掉。然后在 Cloudflare 后台该项目的 **Deployments** 里，在 **All deployments** 列表中找到要回到的那次部署（只能选生产部署），点它的三点菜单 → **Rollback to this deployment**，在弹窗里确认。

## 出了问题

先在 **Actions** 里点进那次运行，在 **Jobs** 下面点 **update**，看哪一步打了红叉。

| 现象 | 原因和处理 |
| --- | --- |
| **核对地图文件** 失败 | `public/maps/` 里的图和索引对不上，或者文件太多，日志会说是哪一种。对不上时会列出前几个文件名，多半是某次提交漏了图，补提交就好。网站保留上一版。 |
| **生成快照** 失败，日志里有"配置文件有误" | `config/` 里某个 JSON 写错了，日志会写出文件名。改正后推送，再手动运行。 |
| **生成快照** 失败，日志里有"没有任何信息源抓到内容" | 这一轮所有信息源都没抓到。网站保留上一版。偶尔一次不用管；连续几次就跑一遍 `probe` 看哪些源不通。 |
| **创建 Pages 项目** 失败 | 先看日志里有没有下一行列出的那几句英文：有，就是令牌或账号 ID 的问题，按下一行处理。没有，多半是项目已经存在：到 Cloudflare 后台的 **Workers & Pages** 看有没有 **war-in-taiwan**，有就不勾选再运行一次。 |
| **创建 Pages 项目** 或 **上传到 Cloudflare Pages** 失败，日志里有下面任意一句：`it's necessary to set a CLOUDFLARE_API_TOKEN environment variable`、`Invalid account ID`、`Failed to automatically retrieve account IDs`、`Authentication error`、`authenticating Wrangler via a custom API token` | 第一句：`CLOUDFLARE_API_TOKEN` 没存进仓库或名字写错。第二句：`CLOUDFLARE_ACCOUNT_ID` 里混进了空格、换行等多余字符。第三句：`CLOUDFLARE_ACCOUNT_ID` 没存进仓库或名字写错。后两句：令牌无效、权限不是 **Cloudflare Pages** / **Edit**，或者账号 ID 不是这个令牌所属的账号。按第 2、3 步重新生成并覆盖。日志里如果还建议补 `User Details`、`Memberships` 权限或运行 `wrangler login`，都不用理会，不要给令牌加权限。 |
| **上传到 Cloudflare Pages** 失败，日志里有 `The Pages project "war-in-taiwan" does not exist.` | Pages 项目还没建，或者 `CLOUDFLARE_ACCOUNT_ID` 填的不是建项目的那个账号。先核对账号 ID，再手动运行一次并勾选创建。这段报错后面建议改用 `wrangler deploy`、改用 Workers 的话不用理会。 |
| 运行成功，但网站地址打不开或没有内容，部署属于 Preview | 项目的生产分支不是 `main`（项目不是按第 4 步建的时候会这样）。删掉这个 Pages 项目，再按第 4 步勾选创建一次。删除方法：自己在电脑的 PowerShell 里依次运行 `npx wrangler@4.177.0 login`（会打开浏览器，登录 Cloudflare 并同意授权）和 `npx wrangler@4.177.0 pages project delete war-in-taiwan`，按提示确认。 |
| 地图上方出现品红色的提示"数据自 月-日 时:分 起没有更新，服务器的抓取可能已停止。" | 超过两个半周期（默认 30 小时）没有成功更新。到 **Actions** 看最近的运行：失败了就按上面几条处理；根本没有新的运行记录，看 `update` 是不是被停用了，点 **Enable workflow**。 |
| 事件列表最上面的"AI 态势概述"里显示"最近一次 AI 态势分析失败，稍后会重试。"（连续一天以上没成功时显示"AI 态势分析已过期，旧的标绘不再显示。"） | 那次运行本身是绿色对勾。展开 **生成快照** 这一步，看日志里"AI 态势分析失败："后面的原因。常见的有四种：余额用完（`credit balance is too low`，到 **Billing** 页点 **Buy credits**）；达到自己设的消费上限（`You have reached your specified API usage limits`，到 **Spend limits** 页调高或等下个月）；密钥无效或已过期（HTTP 401，按 6.3 重建一把并覆盖仓库密钥）；密钥的 **Scope** 选成了 **Organization**（日志里有 `anthropic-workspace-id`，按 6.3 重建）。改正后不会马上重试：等下一次定时运行，或者等那次失败满 1 小时后再手动运行。新闻部分不受影响。 |
| 左侧栏最下面的"信息源"里，某一行的右边用品红字写着"失败 · 上次成功 …" | 这个源这一轮没抓到，它上一轮的事件会保留。鼠标停在这一行上能看到失败原因。偶尔出现是正常的。 |
| 打开着的页面在地图上方出现"页面有新版本，点击重新加载" | 仓库有了新的提交（包括只改 `config/` 或文档）并且已经重新部署。点提示刷新即可。 |

### 关于 60 天自动停用

公开仓库连续 60 天没有任何活动时，GitHub 会自动停用其中的定时任务。这套部署平时不往仓库提交东西，所以会遇到这条规则。`update.yml` 的最后一步（**保活**）在每次定时运行成功走到最后时重新启用自己一遍，用来避免这一点；这是社区通行的做法，GitHub 官方没有保证有效。

如果哪天网站停更而 Actions 里没有新的运行记录，到 **Actions** → **update** 点 **Enable workflow** 就能恢复。

## 退路：在自己的电脑上定时运行

如果 GitHub 的机器抓不到大部分信息源，可以让自己的电脑来抓，网站仍然放在 Cloudflare 上。电脑要在运行时间开着。**这条路写这份手顺书时没有实际跑过。**

第一次（只做一遍）。请自己打开 PowerShell、进入项目文件夹后输入，不要让 Claude Code 之类的 AI 编程助手代为执行：wrangler 发现自己是被 AI 助手调用、而项目又还不存在时，会改成部署一个 Workers 项目，不是这里要的结果。第一条命令会打开浏览器，登录 Cloudflare 并同意授权。如果第 4 步已经在 GitHub 上创建过项目，只运行第一条。需要 Node 22.19 或更高版本（`node --version` 可以查看）：

```powershell
npx wrangler@4.177.0 login
npx wrangler@4.177.0 pages project create war-in-taiwan --production-branch main
```

然后在项目文件夹里新建一个文件 `update-local.cmd`，内容是下面三行：

```bat
cd /d "%~dp0"
node server.js --snapshot dist || exit /b 1
npx wrangler@4.177.0 pages deploy dist --project-name=war-in-taiwan --branch=main
```

第二行失败时会直接结束，不会上传。在 Windows 的"任务计划程序"里新建一个任务，每 12 小时运行一次这个文件（填它的完整路径），并在 GitHub 上停用 `update`。

注意：本机 `.env` 里填了 `ANTHROPIC_API_KEY` 时，每次本机运行都会用这把密钥做一次付费的 AI 分析；不想要就把这一项留空。

## 这套部署不做的事

- 没有"全部失败 15 分钟后重试"和"分析失败 1 小时后重试"，都等下一次定时运行。分析失败后的 1 小时等待仍然有效：这 1 小时内手动运行不会重新分析。
- 改配置不是 30 秒生效，而是下一次运行后生效。
- 访客无法触发抓取或分析，页面只读取一份静态文件，不会让您多花钱。
