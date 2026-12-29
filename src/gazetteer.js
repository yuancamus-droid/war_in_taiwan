// 地名匹配：为一条报道推断它在地图上的位置。
// 一条报道命中多个地名时取最具体的（rank 最大），同级取最先出现的。
import { PLACES } from './places.js';

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const MATCHERS = PLACES.map((entry) => ({
  entry,
  latin: entry.latin.length ? new RegExp(`\\b(?:${entry.latin.map(escapeRegExp).join('|')})\\b`, 'i') : null,
}));

// 与地名同名的舰名、机构名，匹配前先去掉，避免“福建舰”被定位到福建省。
const NOT_PLACES =
  /福建[舰艦号號]|中南海|[东東]海大[学學]|[东東]海[舰艦][队隊]|南海[舰艦][队隊]|\b(?:CNS|carrier)\s+Fujian\b|\bFujian\s+(?:aircraft\s+)?carrier\b/gi;

// 通讯社电头里的城市名不是事件发生地。
const DATELINE = /^\s*(?:（中央社[^）]{0,40}）|[A-Z][A-Za-z .'-]{1,30},\s+[A-Z][a-z]{2,8}\.?\s+\d{1,2}\s+\(CNA\))/;

export function stripDateline(text) {
  return String(text ?? '').replace(DATELINE, '').trim();
}

/** 返回文本中出现的所有地名及其首次出现的位置。 */
export function findPlaces(text) {
  const cleaned = String(text ?? '').replace(NOT_PLACES, ' ');
  const hits = [];
  for (const { entry, latin } of MATCHERS) {
    let index = -1;
    for (const alias of entry.cjk) {
      const at = cleaned.indexOf(alias);
      if (at !== -1 && (index === -1 || at < index)) index = at;
    }
    if (latin) {
      const at = cleaned.search(latin);
      if (at !== -1 && (index === -1 || at < index)) index = at;
    }
    if (index !== -1) hits.push({ entry, index });
  }
  return hits;
}

function mostSpecific(hits) {
  let best = null;
  for (const hit of hits) {
    if (!best || hit.entry.rank > best.entry.rank || (hit.entry.rank === best.entry.rank && hit.index < best.index)) best = hit;
  }
  return best?.entry ?? null;
}

/**
 * 为一条报道推断位置：优先用标题里的地名，标题没有再看摘要。
 * @returns {{id: string, name: string, nameEn: string, lat: number, lon: number, area: boolean} | null}
 */
export function locate(title, summary = '') {
  const entry = mostSpecific(findPlaces(title)) ?? mostSpecific(findPlaces(stripDateline(summary)));
  return entry ? { id: entry.id, name: entry.name, nameEn: entry.nameEn, lat: entry.lat, lon: entry.lon, area: entry.area } : null;
}
