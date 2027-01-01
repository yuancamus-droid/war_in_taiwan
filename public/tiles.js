// 自带的地图图片：陆地图（山影、岸线、河湖都已画好，水面透明）和卫星图（海面也画好了，不透明）。
// 图在 maps/ 里，和索引一起由 scripts/maps/ 里的脚本生成。
import { RELIEF } from './relief-index.js';
import { SAT } from './sat-index.js';

const SETS = { relief: RELIEF, sat: SAT };
// 瓦片画多大。
export const SIZE = 512;
// 一个图片文件的边长：横竖各拼两张瓦片，文件少了四分之三（免费托管最多放两万个）。
const FILE = 1024;
// 同一张图，陆地和色块两层都要用；留最近取的这么多张。画布占内存，手机上画面外只多备一圈瓦片（各图层的 keepBuffer）。
const KEEP = 16;
const images = new Map();

const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`;
const osm = `©&nbsp;${link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')}`;
/** 数据来源要求的署名，写在地图下沿；要求的全文在“说明”里。影像上的色块是按 OpenStreetMap 的岸线裁的。 */
export const CREDIT = { relief: osm, sat: `©&nbsp;${link('https://registry.opendata.aws/esa-worldcover-vito-composites/', 'ESA WorldCover')} 2021, Copernicus Sentinel | ${osm}` };

/** 索引里有没有 (x, y) 这一格：不在这一级做过的范围内返回 undefined，在范围内返回 1 或 0。 */
export function has(areas, x, y, count) {
  for (const [left, top, columns, rows, bits] of areas) {
    // 夏威夷在 180 度以东，索引里接着往右数。
    const i = x < left ? x + count - left : x - left;
    const j = y - top;
    if (i < 0 || i >= columns || j < 0 || j >= rows) continue;
    const at = j * columns + i;
    return (parseInt(bits[at >> 2], 16) >> (at & 3)) & 1;
  }
  return undefined;
}

function load(url) {
  let image = images.get(url);
  if (!image) {
    image = new Promise((resolve, reject) => {
      const picture = new Image();
      picture.onload = () => resolve(picture);
      picture.onerror = () => {
        images.delete(url);
        reject(new Error('没有取到 ' + url));
      };
      picture.src = url;
    });
    images.set(url, image);
    if (images.size > KEEP) images.delete(images.keys().next().value);
  }
  return image;
}

/**
 * 第 z 级的 (x, y) 这一格。细图没做到或者没取到的地方，取远一级的图里对应的一角放大。
 * @param {'relief' | 'sat'} set
 * @returns {Promise<{image: HTMLImageElement | null, part: number[], rough?: boolean}>} 整格是海时 image 是 null；rough 是细图没取到，用粗的顶替
 */
export async function loadTile(set, z, x, y) {
  let failure;
  for (let up = 1; up <= z; up += 1) {
    const areas = SETS[set][z - up];
    const found = areas && has(areas, x >> up, y >> up, 2 ** (z - up));
    // 陆地图里记成 0 的整格是海，不用再找；卫星图的海面也在图里，要接着往上找。
    if (found === undefined || (!found && set === 'sat')) continue;
    if (!found) break;
    const size = FILE / 2 ** up;
    try {
      return { image: await load(`/maps/${set}/${z - up}/${x >> up}/${y >> up}.webp`), part: [(x % 2 ** up) * size, (y % 2 ** up) * size, size, size], rough: Boolean(failure) };
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure) throw failure;
  return { image: null, part: [] };
}

export const drawTile = (pen, { image, part }) => image && pen.drawImage(image, ...part, 0, 0, SIZE, SIZE);
