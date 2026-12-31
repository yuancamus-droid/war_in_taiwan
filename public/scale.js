// 黑白相间的比例尺，单位是公里，按当前视野中部的纬度计算。
import { el } from './format.js';
import { t } from './i18n.js';

const L = window.L;
// 候选长度（公里），取放得下的最大一档。
const LENGTHS = [5000, 2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1];

export function setupScale(map) {
  const bar = el('div', { class: 'scale-bar' }, [el('i'), el('i'), el('i'), el('i')]);
  const end = el('span', { class: 'scale-end' });
  const control = L.control({ position: 'bottomleft' });
  control.onAdd = () => el('div', { class: 'scale' }, [bar, end]);
  control.addTo(map);

  function refresh() {
    const { x, y } = map.getSize().divideBy(2);
    const room = Math.min(150, x * 0.45);
    const metres = map.distance(map.containerPointToLatLng([x, y]), map.containerPointToLatLng([x + 100, y])) / 100;
    const length = LENGTHS.find((n) => (n * 1000) / metres <= room) ?? 0.1;
    bar.style.width = `${(length * 1000) / metres}px`;
    end.textContent = t('map.km', { n: length });
  }
  map.on('zoomend moveend resize', refresh);
  refresh();
  return { refresh };
}
