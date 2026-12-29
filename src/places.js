// 地名数据：把报道中出现的地名映射到地图坐标。
// rank 越大越具体；area 为 true 表示这是一片海空域或省份的示意锚点，而不是确切地点。

// 英文界面用的地名：默认取第一个拉丁别名，这里列出需要另写的。
const EN_NAMES = {
  'median-line': 'Median line',
  'sw-adiz': 'Southwestern ADIZ',
  'east-waters': 'Waters east of Taiwan',
  'around-taiwan': 'Around Taiwan (location unspecified)',
  pratas: 'Pratas Island',
  senkaku: 'Senkaku / Diaoyu Islands',
  batanes: 'Batanes Islands',
};

const place = (id, name, lat, lon, rank, cjk, latin = [], area = false) => ({
  id, name, nameEn: EN_NAMES[id] ?? latin[0] ?? name, lat, lon, rank, cjk, latin, area,
});

export const PLACES = [
  // 海空域锚点
  place('median-line', '海峡中线', 25.3, 120.2, 4, ['海峡中线', '海峽中線', '台海中线', '台海中線'], ['median line'], true),
  place('sw-adiz', '西南空域', 21.9, 118.6, 4, ['西南空域', '西南海域', '西南防空識別區', '西南防空识别区'], ['southwestern ADIZ', 'southwest ADIZ'], true),
  place('bashi', '巴士海峡', 21.3, 121.5, 4, ['巴士海峡', '巴士海峽', '吕宋海峡', '呂宋海峽'], ['Bashi Channel', 'Bashi Strait', 'Luzon Strait'], true),
  place('miyako-strait', '宫古海峡', 24.9, 125.6, 4, ['宫古海峡', '宮古海峽'], ['Miyako Strait'], true),
  place('east-waters', '台湾东部海空域', 23.4, 122.9, 3, ['東部外海', '东部外海', '東部海域', '东部海域', '東部空域', '东部空域'], ['east of Taiwan'], true),
  place('taiwan-strait', '台湾海峡', 24.25, 119.45, 1, ['台湾海峡', '台灣海峽', '臺灣海峽', '台海', '臺海'], ['Taiwan Strait'], true),
  place('east-china-sea', '东海', 28.3, 124.3, 1, ['东海', '東海'], ['East China Sea'], true),
  place('south-china-sea', '南海', 18.5, 115.5, 1, ['南海', '南中国海', '南中國海'], ['South China Sea'], true),
  place('philippine-sea', '菲律宾海', 20.5, 127.0, 1, ['菲律宾海', '菲律賓海'], ['Philippine Sea'], true),
  // 报道只说“台湾周边”时的示意锚点，放在岛中心；rank 最低，有更具体的地名就不用它。
  place('around-taiwan', '台湾周边（未指明位置）', 23.75, 121.0, 0, ['台湾周边', '台灣周邊', '臺灣周邊', '台海周边', '台海周邊', '臺海周邊'], ['around Taiwan', 'near Taiwan', 'surrounding Taiwan', 'around the island', 'near the island', 'near island'], true),

  // 台湾外岛与要点
  place('kinmen', '金门', 24.44, 118.33, 4, ['金门', '金門'], ['Kinmen', 'Quemoy']),
  place('matsu', '马祖', 26.16, 119.95, 4, ['马祖', '馬祖'], ['Matsu']),
  place('dongyin', '东引', 26.37, 120.49, 4, ['东引', '東引'], ['Dongyin']),
  place('wuqiu', '乌坵', 24.99, 119.45, 4, ['乌坵', '烏坵'], ['Wuqiu', 'Wuchiu']),
  place('penghu', '澎湖', 23.57, 119.58, 4, ['澎湖'], ['Penghu', 'Pescadores']),
  place('pratas', '东沙岛', 20.7, 116.72, 4, ['东沙', '東沙'], ['Pratas', 'Dongsha']),
  place('lanyu', '兰屿', 22.05, 121.55, 4, ['兰屿', '蘭嶼'], ['Lanyu', 'Orchid Island']),
  place('ludao', '绿岛', 22.66, 121.49, 4, ['绿岛', '綠島'], ['Green Island']),
  place('zuoying', '左营', 22.7, 120.27, 4, ['左营', '左營'], ['Zuoying', 'Tsoying']),
  place('suao', '苏澳', 24.59, 121.86, 4, ['苏澳', '蘇澳'], ['Suao', "Su'ao"]),
  place('hengchun', '恒春', 22.0, 120.75, 4, ['恒春', '恆春'], ['Hengchun']),

  // 台湾本岛县市
  place('keelung', '基隆', 25.13, 121.74, 3, ['基隆'], ['Keelung']),
  place('new-taipei', '新北', 25.01, 121.46, 3, ['新北'], ['New Taipei']),
  place('taoyuan', '桃园', 24.99, 121.3, 3, ['桃园', '桃園'], ['Taoyuan']),
  place('hsinchu', '新竹', 24.8, 120.97, 3, ['新竹'], ['Hsinchu']),
  place('taichung', '台中', 24.15, 120.67, 3, ['台中', '臺中'], ['Taichung']),
  place('chiayi', '嘉义', 23.48, 120.45, 3, ['嘉义', '嘉義'], ['Chiayi']),
  place('tainan', '台南', 23.0, 120.21, 3, ['台南', '臺南'], ['Tainan']),
  place('kaohsiung', '高雄', 22.63, 120.3, 3, ['高雄'], ['Kaohsiung']),
  place('pingtung', '屏东', 22.67, 120.49, 3, ['屏东', '屏東'], ['Pingtung']),
  place('hualien', '花莲', 23.98, 121.6, 3, ['花莲', '花蓮'], ['Hualien']),
  place('taitung', '台东', 22.76, 121.14, 3, ['台东', '台東', '臺東'], ['Taitung']),
  place('yilan', '宜兰', 24.75, 121.75, 3, ['宜兰', '宜蘭'], ['Yilan']),
  // “台北”常被用来指代台湾当局，优先级放低。
  place('taipei', '台北', 25.04, 121.56, 2, ['台北', '臺北'], ['Taipei']),

  // 大陆东南沿海
  place('pingtan', '平潭', 25.5, 119.79, 4, ['平潭'], ['Pingtan']),
  place('fuzhou', '福州', 26.07, 119.3, 3, ['福州'], ['Fuzhou']),
  place('xiamen', '厦门', 24.48, 118.09, 3, ['厦门', '廈門'], ['Xiamen', 'Amoy']),
  place('quanzhou', '泉州', 24.87, 118.68, 3, ['泉州'], ['Quanzhou']),
  place('zhangzhou', '漳州', 24.51, 117.65, 3, ['漳州'], ['Zhangzhou']),
  place('shantou', '汕头', 23.35, 116.68, 3, ['汕头', '汕頭'], ['Shantou']),
  place('wenzhou', '温州', 28.0, 120.7, 3, ['温州', '溫州'], ['Wenzhou']),
  place('ningbo', '宁波', 29.87, 121.55, 3, ['宁波', '寧波'], ['Ningbo']),
  place('fujian', '福建', 26.0, 118.3, 1, ['福建'], ['Fujian'], true),
  place('zhejiang', '浙江', 29.0, 120.0, 1, ['浙江'], ['Zhejiang'], true),

  // 周边
  place('yonaguni', '与那国岛', 24.46, 122.99, 4, ['与那国', '與那國', '与那國'], ['Yonaguni']),
  place('senkaku', '钓鱼岛', 25.75, 123.47, 4, ['钓鱼岛', '釣魚台', '釣魚臺', '尖阁', '尖閣'], ['Senkaku', 'Diaoyu']),
  place('ishigaki', '石垣岛', 24.34, 124.16, 4, ['石垣'], ['Ishigaki']),
  place('miyako', '宫古岛', 24.8, 125.28, 4, ['宫古岛', '宮古島'], ['Miyako']),
  place('batanes', '巴丹群岛', 20.45, 121.97, 4, ['巴丹'], ['Batanes']),
  place('okinawa', '冲绳', 26.33, 127.8, 3, ['冲绳', '沖繩'], ['Okinawa']),
  place('luzon', '吕宋岛', 17.5, 121.5, 1, ['吕宋', '呂宋'], ['Luzon'], true),
];
