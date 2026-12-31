// 校验手工维护的配置：单位、态势标绘（战线等）和捐款方式。
// 配置是人手写的，这里只放行格式正确的条目，其余丢弃，避免一处笔误让整张地图出错。
import { safeUrl } from './rss.js';

export const FACTION_IDS = ['pla', 'roc', 'us', 'jp', 'kr', 'ph', 'au'];
export const UNIT_TYPE_IDS = ['naval', 'air', 'ground', 'hq', 'missile'];
export const OVERLAY_KINDS = ['front', 'advance', 'held', 'zone'];
export const DONATION_TYPES = ['link', 'address', 'qr'];

const MAX_OVERLAYS = 200;
const MAX_POINTS = 500;
const MAX_METHODS = 12;
// 二维码图片只能放在 public/donate/ 下，不接受外链。
const QR_PATH = /^\/donate\/[\w.-]+\.(?:png|svg|jpg|jpeg|webp)$/i;

const text = (value, max = 300) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const validLat = (value) => Number.isFinite(value) && value >= -90 && value <= 90;
const validLon = (value) => Number.isFinite(value) && value >= -180 && value <= 180;

export function sanitizeUnits(raw) {
  return (Array.isArray(raw?.units) ? raw.units : [])
    .filter((unit) => FACTION_IDS.includes(unit?.faction) && UNIT_TYPE_IDS.includes(unit?.type) && validLat(unit.lat) && validLon(unit.lon))
    .map((unit) => ({
      id: text(String(unit.id ?? ''), 80),
      name: text(unit.name),
      nameEn: text(unit.nameEn),
      faction: unit.faction,
      type: unit.type,
      lat: unit.lat,
      lon: unit.lon,
      note: text(unit.note),
      noteEn: text(unit.noteEn),
    }));
}

function sanitizePoints(points) {
  if (!Array.isArray(points) || points.length > MAX_POINTS) return null;
  const clean = [];
  for (const point of points) {
    if (!Array.isArray(point) || point.length !== 2 || !validLat(point[0]) || !validLon(point[1])) return null;
    clean.push([point[0], point[1]]);
  }
  return clean;
}

/** 线（front / advance）至少 2 个点，占领区（held）和区域（zone）至少 3 个点；占领区还必须写明占领方，否则没法上色。 */
export const validShape = ({ kind, faction }, points) => points.length >= (kind === 'held' || kind === 'zone' ? 3 : 2) && (kind !== 'held' || FACTION_IDS.includes(faction));

/** 点的顺序是 [纬度, 经度]。 */
export function sanitizeOverlays(raw) {
  const overlays = [];
  for (const [index, item] of (Array.isArray(raw?.overlays) ? raw.overlays : []).entries()) {
    if (overlays.length >= MAX_OVERLAYS) break;
    if (!OVERLAY_KINDS.includes(item?.kind)) continue;
    const points = sanitizePoints(item.points);
    if (!points || !validShape(item, points)) continue;
    const asOf = Date.parse(item.asOf);
    overlays.push({
      id: text(String(item.id ?? ''), 80) || `overlay-${index}`,
      kind: item.kind,
      faction: FACTION_IDS.includes(item.faction) ? item.faction : null,
      name: text(item.name),
      nameEn: text(item.nameEn),
      note: text(item.note, 600),
      noteEn: text(item.noteEn, 600),
      asOf: Number.isNaN(asOf) ? null : new Date(asOf).toISOString(),
      source: text(item.source),
      sourceUrl: safeUrl(item.sourceUrl ?? ''),
      points,
    });
  }
  return overlays;
}

function sanitizeMethod(method) {
  if (!DONATION_TYPES.includes(method?.type)) return null;
  let value = text(method.value, 500);
  if (method.type === 'link') {
    value = safeUrl(value);
    // 捐款链接只接受 https，避免付款页面被中途篡改。
    if (!value.startsWith('https://')) return null;
  } else if (method.type === 'qr') {
    if (!QR_PATH.test(value)) return null;
  } else if (!value) {
    return null;
  }
  const label = text(method.label, 80);
  const labelEn = text(method.labelEn, 80);
  if (!label && !labelEn) return null;
  return { type: method.type, label: label || labelEn, labelEn, value, note: text(method.note), noteEn: text(method.noteEn) };
}

/** 没有启用，或者没有任何一条有效的收款方式时返回 null，页面上就不显示捐款入口。 */
export function sanitizeDonation(raw) {
  const donation = raw?.donation;
  if (donation?.enabled !== true) return null;
  const methods = (Array.isArray(donation.methods) ? donation.methods : []).map(sanitizeMethod).filter(Boolean).slice(0, MAX_METHODS);
  if (methods.length === 0) return null;
  return { message: text(donation.message, 600), messageEn: text(donation.messageEn, 600), methods };
}
