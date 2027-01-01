// 逐个下载 OpenStreetMap 的分区数据并抽取（extract.py），抽完就删原包：OPEN=<数据目录> PY=<python> node fetch-osm.mjs [只做哪几个,...]
// 已经有结果的跳过，要重做就先删 osm/<名字>.pkl。有失败的就再跑一次。数据：Geofabrik，https://download.geofabrik.de
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, statfsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { OPEN, PY = 'python' } = process.env;
const china = ['taiwan', 'fujian', 'guangdong', 'zhejiang', 'jiangxi', 'shanghai', 'jiangsu', 'anhui', 'hong-kong', 'macau', 'hainan', 'guangxi', 'hunan', 'hubei', 'shandong', 'henan', 'hebei', 'beijing', 'tianjin', 'liaoning', 'shanxi', 'chongqing', 'guizhou', 'shaanxi', 'sichuan', 'yunnan', 'gansu', 'ningxia', 'inner-mongolia', 'jilin', 'heilongjiang', 'qinghai', 'xinjiang', 'tibet'];
const japan = ['kyushu', 'kanto', 'kansai', 'chugoku', 'tohoku', 'chubu', 'shikoku', 'hokkaido'];
const PATHS = Object.fromEntries([
  ...china.map((name) => [name, name === 'taiwan' ? 'asia/taiwan' : 'asia/china/' + name]),
  ...japan.map((name) => [name, 'asia/japan/' + name]),
  ...['philippines', 'south-korea', 'north-korea', 'vietnam', 'laos', 'cambodia', 'malaysia-singapore-brunei', 'thailand', 'myanmar', 'mongolia', 'east-timor', 'indonesia', 'bangladesh', 'bhutan'].map((name) => [name, 'asia/' + name]),
  ...['american-oceania', 'australia', 'papua-new-guinea', 'new-zealand', 'palau', 'fiji', 'new-caledonia', 'micronesia', 'marshall-islands', 'solomon-islands', 'vanuatu', 'samoa', 'tonga', 'nauru', 'kiribati', 'tuvalu', 'polynesie-francaise', 'wallis-et-futuna', 'cook-islands', 'niue', 'tokelau'].map((name) => [name, 'australia-oceania/' + name]),
  ['north-east-india', 'asia/india/north-eastern-zone'], ['hawaii', 'north-america/us/hawaii'], ['far-eastern-fed-district', 'russia/far-eastern-fed-district'],
  // 这两个小岛没有单独的分区，直接向 Overpass 要：[南, 西, 北, 东]
  ...[['diego-garcia', '-7.5,72.3,-7.2,72.5'], ['pratas', '20.68,116.68,20.75,116.76']].map(([name, box]) => [name, 'https://overpass-api.de/api/interpreter?data=' + encodeURIComponent(`[out:xml][timeout:60];(way(${box});>;);out;`)]),
]);
const list = process.argv[2] ? process.argv[2].split(',') : Object.keys(PATHS);
mkdirSync(OPEN + '/osm', { recursive: true });
const say = (text) => console.log(new Date().toTimeString().slice(0, 8) + ' ' + text);
const run = (command, args) => new Promise((done) => {
  let out = '';
  const child = spawn(command, args);
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => (out += data));
  child.on('close', (code) => done([code, out.trim().slice(-900)]));
});
let bad = 0;
// 抽取很占内存，一次只抽一个；下载可以先走一步。
let turn = Promise.resolve();
async function worker() {
  while (list.length) {
    const name = list.shift();
    const url = PATHS[name].startsWith('http') ? PATHS[name] : `https://download.geofabrik.de/${PATHS[name]}-latest.osm.pbf`;
    const [pbf, pkl] = [`${OPEN}/osm/${name}.osm${url.endsWith('.pbf') ? '.pbf' : ''}`, `${OPEN}/osm/${name}.pkl`];
    if (existsSync(pkl)) continue;
    const disk = statfsSync(OPEN);
    if (disk.bavail * disk.bsize < 4e9) { say('磁盘不足 4 GB，停在 ' + name); bad += 1; return; }
    const start = Date.now();
    let [code, text] = await run('curl', ['-sSL', '--fail', '--retry', '3', '-A', 'map-build-script', '-o', pbf, url]);
    if (code) { say(name + ' 下载失败 ' + text); bad += 1; continue; }
    const fetched = Date.now();
    const mine = turn.then(() => run(PY, [fileURLToPath(new URL('extract.py', import.meta.url)), pbf, pkl]));
    turn = mine;
    [code, text] = await mine;
    rmSync(pbf, { force: true });
    if (code) bad += 1;
    say(`${name} ${code} 下载 ${Math.round((fetched - start) / 1000)} s，抽取 ${Math.round((Date.now() - fetched) / 1000)} s\n${text}`);
  }
}
await Promise.all([worker(), worker()]);
say(bad ? bad + ' 个没做成，再跑一次' : '都做好了');
process.exitCode = bad ? 1 : 0;
