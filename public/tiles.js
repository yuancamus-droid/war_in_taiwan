// Esri 瓦片：这一级没有图时，取上面级别的对应部分放大。卫星影像和道路都用它。
const L = window.L;
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const TILE = 256;
const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`;

/**
 * 图源要求的署名，写在地图下沿。来源取自各服务的 copyrightText（2026-12-31 核对）；Esri 会改名单，隔一阵要再对一次。
 * 规则：https://developers.arcgis.com/documentation/esri-and-data-attribution/interactive-maps/
 */
export const CREDIT = {
  esri: `Powered by ${link('https://www.esri.com/', 'Esri')}`,
  imagery: 'Vantor, Earthstar Geographics, GIS User Community',
  roads: `HERE, Garmin, © ${link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')} contributors`,
};

/**
 * 能不能读到画布的真像素。Firefox 的反指纹模式（Tor、LibreWolf 默认开）读回来的是随机数，照着上色会变成一片彩条。
 * 画四个已知颜色读一次。有的浏览器只加一两级的噪声，不影响上色，所以留了余量。
 */
export const canRead = (() => {
  const known = [[140, 170, 199], [214, 211, 200], [20, 32, 43], [255, 0, 0]];
  const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  known.forEach((color, i) => {
    pen.fillStyle = `rgb(${color})`;
    pen.fillRect(i, 0, 1, 1);
  });
  const { data } = pen.getImageData(0, 0, known.length, 1);
  return known.every((color, i) => color.every((value, c) => Math.abs(value - data[i * 4 + c]) < 24));
})();

const loadImage = (url, readable) =>
  new Promise((resolve, reject) => {
    const image = new Image();
    // 要逐像素改色的才需要跨域读取；服务器回 404 时不带跨域头，用不着的就别要求。
    if (readable) image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('没有瓦片 ' + url));
    image.src = url;
  });

/**
 * options.path 是图层，options.floor 是保证有图的级别：比它更细的级别缺图时往上找，找到它为止。
 * options.fine 为 1 时取大一级的图缩一半显示（高分屏用，tileSize 要一起减半）。options.paint 可选，画好后逐像素改色。
 */
export const EsriTiles = L.GridLayer.extend({
  createTile({ x, y, z }, done) {
    const { path, floor, fine = 0, paint } = this.options;
    const zoom = z + fine;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = TILE;
    const pen = canvas.getContext('2d', { willReadFrequently: Boolean(paint) });
    const draw = async (up) => {
      let image;
      try {
        // blankTile=false：没有图时回 404，而不是一张写着“暂无数据”的图。
        image = await loadImage(`${ESRI}/${path}/MapServer/tile/${zoom - up}/${y >> up}/${x >> up}?blankTile=false`, paint);
      } catch (error) {
        if (zoom - up <= floor) throw error;
        return draw(up + 1);
      }
      const part = TILE / 2 ** up;
      pen.drawImage(image, (x % 2 ** up) * part, (y % 2 ** up) * part, part, part, 0, 0, TILE, TILE);
      if (paint) {
        const picture = pen.getImageData(0, 0, TILE, TILE);
        paint(picture.data);
        pen.putImageData(picture, 0, 0);
      }
    };
    draw(0).then(
      () => {
        // Leaflet 按 img 的 complete 判断瓦片是否已载入；画布没有这个属性，缺了它缩放时会先闪白。
        canvas.complete = true;
        done(null, canvas);
      },
      (error) => done(error, canvas),
    );
    return canvas;
  },
});

/** 卫星影像。城镇一带的原图细到 17、18 级，海上只到 13 级左右。 */
export function imageryTiles() {
  const fine = L.Browser.retina ? 1 : 0;
  return new EsriTiles({ path: 'World_Imagery', floor: 8, fine, tileSize: TILE / 2 ** fine, maxZoom: 17, className: 'tiles-imagery', attribution: CREDIT.imagery });
}
