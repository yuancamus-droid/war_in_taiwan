// 前端共用的常量。显示用的文字不在这里，统一走 i18n 词典。
// 各方用油墨色区分；事件一律用品红，烈度只靠符号形状区分，两套编码互不相撞。
export const FACTION_COLORS = { pla: '#b8341f', roc: '#1d5f9e', us: '#5d4a9e', jp: '#3c7a34', kr: '#0d7a80', ph: '#8a6a00', au: '#9c541c' };
export const NEUTRAL_COLOR = '#15242d';
export const EVENT_COLOR = '#a8216b';
// 战线用比基地标记更跳的颜色，在绿色山地上也是最醒目的线。
export const LINE_COLORS = { ...FACTION_COLORS, pla: '#c8102e', roc: '#123f73' };
// 与 src/classify.js 的 SEVERITY 对应，没列出的都是 2（军事活动）。
export const CATEGORY_SEVERITY = { combat: 3, posture: 1, context: 1 };
export const UNIT_TYPES = ['naval', 'air', 'ground', 'hq', 'missile'];
export const OVERLAY_KINDS = ['front', 'advance', 'held', 'zone'];
