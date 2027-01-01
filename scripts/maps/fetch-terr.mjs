// 下载还缺的高程：OPEN=<数据目录> PY=<python> node fetch-terr.mjs。有没取到的就再跑一次。要哪些由 build_relief.py need 列出：
// terr/：AWS 公开高程图（terrarium），https://registry.opendata.aws/terrain-tiles/。
// glo/：台湾海峡一带的 Copernicus GLO-30，https://registry.opendata.aws/copernicus-dem/。
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { PY = 'python' } = process.env;
// curl 的下载清单把反斜杠当转义符。
const OPEN = process.env.OPEN.replaceAll('\\', '/');
const url = (path) => {
  const cell = path.match(/^glo\/(.+)_DEM\.tif$/)?.[1];
  const tile = `Copernicus_DSM_COG_10_${cell}_00_DEM`;
  return cell ? `https://copernicus-dem-30m.s3.amazonaws.com/${tile}/${tile}.tif` : 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/' + path.slice('terr/'.length);
};
const need = spawnSync(PY, [fileURLToPath(new URL('build_relief.py', import.meta.url)), 'need'], { encoding: 'utf8', maxBuffer: 1e8 });
if (need.status !== 0) throw new Error('列不出要哪些高程：' + need.stderr);
const list = need.stdout.split(/\s+/).filter(Boolean);
writeFileSync(OPEN + '/terr.cfg', list.map((path) => `url = "${url(path)}"\noutput = "${OPEN}/${path}"\n`).join(''));
if (list.length) spawnSync('curl', ['--parallel', '--parallel-max', '40', '--create-dirs', '--fail', '--remove-on-error', '--retry', '4', '-sS', '-K', OPEN + '/terr.cfg'], { stdio: ['ignore', 'inherit', 'inherit'] });
const left = list.filter((path) => !existsSync(OPEN + '/' + path)).length;
console.log(`要下载 ${list.length} 个，没取到 ${left} 个`);
process.exitCode = left ? 1 : 0;
