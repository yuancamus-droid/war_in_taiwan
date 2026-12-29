// 关键词归类：判断报道是否与台海军事态势相关，并给出类别、烈度、涉及方和数量。
// 这只是基于关键词的粗略归类，不代表对报道内容的核实。
import { findPlaces, stripDateline } from './gazetteer.js';

export const CATEGORIES = {
  combat: '交火 / 打击',
  missile: '导弹',
  blockade: '封锁 / 管制',
  cyber: '网络 / 电磁',
  exercise: '演习',
  air: '空中活动',
  naval: '海上活动',
  posture: '军备 / 部署',
  context: '相关背景',
};

// 按优先级排列，命中第一条即为类别。
const RULES = [
  ['combat', /[击擊]落|[击擊]沉|[开開]火|交火|空[袭襲]|[轰轟]炸(?![机機])|[炮砲][击擊]|[伤傷]亡|[阵陣]亡|\b(?:shot down|shoots? down|sunk|sinks?|opens? fire|opened fire|airstrikes?|air strikes?|shelling|shelled|casualties)\b/i],
  ['missile', /[飞飛][弹彈]|[导導][弹彈]|火箭[军軍弹彈]|\b(?:missiles?|rockets?|ballistic)\b/i],
  ['blockade', /封[锁鎖控]|禁航|禁[飞飛]|航行警告|[临臨][检檢]|\b(?:blockades?|quarantine|no-fly|exclusion zone)\b/i],
  ['cyber', /[网網][络路]攻[击擊]|[駭黑]客|[电電][磁子][战戰]|海[缆纜]|\b(?:cyber ?attacks?|hackers?|hacking|jamming|undersea cables?|subsea cables?)\b/i],
  ['exercise', /[军軍]演|演[习習訓训]|[联聯]合利[剑劍]|海[峡峽]雷霆|[汉漢]光|\b(?:drills?|exercises?|war ?games?|Han Kuang|Joint Sword|Strait Thunder)\b/i],
  // 水下无人载具要排在 air 之前，否则会被 “drone / 无人机” 抢先命中。
  ['naval', /水下[无無]人|[无無]人[潜潛]|\b(?:underwater drones?|unmanned submersibles?|submersibles?)\b/i],
  ['air', /共[机機]|[军軍][机機]|[战戰][机機]|[轰轟]炸[机機]|[无無]人[机機]|[扰擾]台|防空[识識][别別][区區]|架次|\b(?:aircraft|warplanes?|fighter jets?|bombers?|drones?|sorties|ADIZ|balloons?)\b/i],
  ['naval', /共[舰艦]|[军軍][舰艦]|航母|航空母[舰艦]|[驱驅]逐[舰艦]|[护護][卫衛][舰艦]|[潜潛][舰艦艇]|海警|海巡|[舰艦][艇队隊]|\b(?:warships?|vessels?|aircraft carriers?|destroyers?|frigates?|submarines?|coast guard|navy|naval|maritime militia)\b/i],
  ['posture', /解放[军軍]|共[军軍]|[国國][军軍]|[国國]防部|[军軍]事|[军軍][购購售]|武器|\b(?:military|PLA|troops|armed forces|arms sales?|weapons?|defen[cs]e ministry|MND)\b/i],
];

const SEVERITY = { combat: 3, missile: 2, blockade: 2, cyber: 2, exercise: 2, air: 2, naval: 2, posture: 1, context: 1 };

const REGION = /台[湾灣海]|臺[灣海]|[两兩]岸|\bTaiwan|\bcross-strait\b/i;

// 标题主要在讲其他战场时，只作为背景信息，不当作台海事件。
const OTHER_THEATRE =
  /古巴|[乌烏]克[兰蘭]|俄[罗羅]斯|俄[军軍]|普[京丁廷]|以色列|伊朗|加[萨薩]|芬[兰蘭]|\b(?:Cuba|Havana|Ukrain\w*|Russia\w*|Putin|Israel\w*|Iran\w*|Gaza|Finland)\b/i;

const FACTIONS = [
  ['pla', /解放[军軍]|共[军軍机機舰艦]|中共|[东東]部[战戰][区區]|海警|\b(?:PLA|PLAN|PLAAF|Chinese|Beijing|China)\b/i],
  ['roc', /[国國][军軍]|[国國]防部|海巡|台[军軍]|\b(?:Taiwan(?:'s|ese)? (?:military|navy|air force|army|coast guard|forces)|MND)\b/i],
  ['us', /美[军軍舰艦机機国國]|五角大[厦廈]|印太司令部|\bU\.S\.|\b(?:US|USS|Pentagon|INDOPACOM|American)\b/],
  ['jp', /自[卫衛][队隊]|日本|\b(?:Japan(?:ese)?|JSDF|JMSDF)\b/i],
];

const AIRCRAFT = /共[机機]\s*(\d{1,3})\s*架|(\d{1,3})\s*架次|\b(\d{1,3})\s+(?:Chinese |PLA )?(?:military )?(?:aircraft|warplanes|sorties)\b/i;
const VESSELS = /共[舰艦]\s*(\d{1,3})\s*艘|(\d{1,3})\s*艘(?:次)?(?:共|[军軍])?[舰艦]|\b(\d{1,3})\s+(?:Chinese |PLA |PLAN )?(?:naval |navy )?(?:vessels|ships|warships)\b/i;

function firstNumber(text, pattern) {
  const match = pattern.exec(text);
  if (!match) return null;
  const raw = match.slice(1).find((group) => group !== undefined);
  return raw === undefined ? null : Number(raw);
}

/**
 * @returns {{category: string, severity: number, factions: string[], metrics: {aircraft: number | null, vessels: number | null}} | null}
 *          与台海军事态势无关时返回 null。
 */
export function classify(title, summary = '') {
  const text = `${title} ${stripDateline(summary)}`;
  // 类别只看标题：摘要里顺带出现的军事词汇不足以说明报道的主题。
  const rule = RULES.find(([, pattern]) => pattern.test(title));
  if (!rule) return null;
  if (!REGION.test(text) && findPlaces(text).length === 0) return null;

  const category = OTHER_THEATRE.test(title) ? 'context' : rule[0];
  return {
    category,
    severity: SEVERITY[category],
    factions: FACTIONS.filter(([, pattern]) => pattern.test(text)).map(([id]) => id),
    metrics: { aircraft: firstNumber(text, AIRCRAFT), vessels: firstNumber(text, VESSELS) },
  };
}
