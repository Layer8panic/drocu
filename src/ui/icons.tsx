import type { Cat, Dir, Step } from '../core/types.ts';

/* Tutte le icone su griglia 24, tratto 2. */
const P = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  gear: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  locate: '<circle cx="12" cy="12" r="6"/><path d="M12 2.5V6M12 18v3.5M2.5 12H6M18 12h3.5"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/>',
  home: '<path d="m3.5 11.5 8.5-7.5 8.5 7.5M6 9.5V20h12V9.5"/>',
  work: '<rect x="3.5" y="8" width="17" height="11.5" rx="2"/><path d="M9 8V5.5h6V8M3.5 13h17"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5.2l3.3 2"/>',
  star: '<path d="m12 4 2.4 5 5.6.8-4 3.9 1 5.5-5-2.7-5 2.7 1-5.5-4-3.9 5.6-.8z"/>',
  pin: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.4"/>',
  car: '<path d="M4 16.5v-4l2-5.5h12l2 5.5v4z"/><path d="M4 12.5h16M6 16.5V19M18 16.5V19"/>',
  walk: '<circle cx="13" cy="4.5" r="1.7"/><path d="m9 21 2.5-6L9 12.5l1-5 3 .5 2 3 3 1M13 14.5l2.5 6.5M10 8 7 9.5V13"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>', back: '<path d="m14.5 5-7 7 7 7"/>', next: '<path d="m9.5 5 7 7-7 7"/>', up: '<path d="m5 15 7-7 7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', more: '<path d="M5 8h14M5 16h14"/>', list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  sound: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>', mute: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5"/>',
  share: '<path d="M12 15V4M8 7.5 12 3.5l4 4M6 11H4.5v9h15v-9H18"/>', hud: '<path d="M3 17 6 6h12l3 11z"/><path d="M8.5 14.5h7"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/>', pause: '<path d="M8.5 5.5v13M15.5 5.5v13" stroke-width="3"/>',
  fuel: '<path d="M5 20V5.5A1.5 1.5 0 0 1 6.5 4h6A1.5 1.5 0 0 1 14 5.5V20M3.5 20h12M7.5 8.5h4M14 11h1.5a1.5 1.5 0 0 1 1.5 1.5V16a1.5 1.5 0 0 0 3 0V9l-3-3"/>',
  bolt: '<path d="M13 3 5.5 13.5H11L10 21l7.5-10.5H12z"/>', rest: '<path d="M4 9h13v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM17 10.5h1.5a2.5 2.5 0 0 1 0 5H17M8 3v2.5M12 3v2.5"/>',
  peak: '<path d="m3 19 6.5-12 4 7 2-3L21 19z"/>', temp: '<path d="M10 13.5V5.5a2 2 0 0 1 4 0v8a4 4 0 1 1-4 0zM12 9v8"/>', flake: '<path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5"/>',
  food: '<path d="M7 3v7a2.5 2.5 0 0 0 5 0V3M9.5 3v18M17 21v-7h-2V7c0-2 1-4 2-4z"/>', shop: '<path d="M5 8h14l-1 12H6zM9 8V6.5a3 3 0 0 1 6 0V8"/>', health: '<path d="M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5z"/>',
  bed: '<path d="M3 19V6M3 15h18v4M21 15v-2.5a3 3 0 0 0-3-3h-7V15"/><circle cx="7" cy="11" r="1.8"/>', see: '<path d="M4 9.5 12 4l8 5.5zM6 10v7M10 10v7M14 10v7M18 10v7M4 20h16"/>', parking: '<path d="M8 20V4h5a4.5 4.5 0 0 1 0 9H8"/>',
  school: '<path d="m2.5 9.5 9.5-4.5 9.5 4.5-9.5 4.5zM6.5 11.5V16c3 2.5 8 2.5 11 0v-4.5M21.5 9.5V15"/>', police: '<path d="m12 3 7.5 3v5.5c0 4.5-3 7.8-7.5 9.5-4.5-1.700-7.500-5-7.500-9.500V6z"/>', bus: '<path d="M5 17V6.500A2 2 0 0 1 7 4.500h10a2 2 0 0 1 2 2V17zM5 12h14M7.500 17v2.500M16.500 17v2.500"/>', tree: '<path d="M12 21v-7M12 3 6 11h3l-4 5h14l-4-5h3z"/>',
  wind: '<path d="M3 9h11a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 17h7a2 2 0 1 1-2 2"/>', cloud: '<path d="M7 18a4.5 4.5 0 0 1 .4-9A5.5 5.5 0 0 1 18 10.5 3.8 3.8 0 0 1 17.5 18z"/>', layers: '<path d="m12 4 9 5-9 5-9-5zM3.5 13.5 12 18l8.5-4.5"/>',
  plane: '<path d="M12 2.8c1 0 1.4 1.4 1.4 2.7v4.2l7.6 5v2.3l-7.6-2.3v3.6l2.3 1.8v1.7L12 20.8l-3.7 1v-1.7l2.3-1.8v-3.6L3 17v-2.3l7.6-5V5.5c0-1.3.4-2.7 1.4-2.7z" fill="currentColor" stroke="none"/>', menu: '<path d="M4 5h16M4 12h10M4 19h16M18 9.5l2.5 2.5-2.5 2.5"/>', user: '<circle cx="12" cy="8" r="3.5"/><path d="M4.5 20c1-4 4-6 7.5-6s6.5 2 7.5 6"/>',
  camera: '<path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  hairpin: '<path d="M7 21V9.5a5 5 0 0 1 10 0V16M13.5 12.5 17 16l3.5-3.5"/>',
  curve: '<path d="M7 21V14a5 5 0 0 1 5-5h6M14.5 5.5 18 9l-3.5 3.5"/>', sun: '<path d="M4 17h16M7 17a5 5 0 0 1 10 0M12 5v3M4.5 9.5l2 2M19.5 9.5l-2 2"/>',
  rain: '<path d="M7 14.5a4 4 0 0 1 .5-8 5 5 0 0 1 9.5 1.5 3.3 3.3 0 0 1 0 6.5zM9 17.5 8 20M13 17.5 12 20M17 17.5 16 20"/>', down: '<path d="M12 4v13M6.5 12l5.5 5.5 5.5-5.5M5 21h14"/>',
  euro: '<path d="M17.5 6.5A7 7 0 1 0 17.5 17.5M4 10.5h9M4 13.5h8"/>', toll: '<path d="M4 20V9h6v11M10 12l10-4M20 20v-4M3 20h18"/>', trash: '<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', road: '<path d="M8 4 5 20M16 4l3 16M12 5v3M12 11v3M12 17v3"/>', book: '<path d="M5 4.5h11a3 3 0 0 1 3 3V20H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11"/>', swap: '<path d="M8 4v15M4.5 15.5 8 19l3.5-3.5M16 20V5M12.5 8.5 16 5l3.5 3.5"/>',
  flag: '<path d="M6 21V4M6 5h12l-2.5 4L18 13H6"/>',
} as const;
export type IconName = keyof typeof P;

const C: Record<Cat, string> = {
  fixed_camera: '<path d="M4 8h3.5L9 5.5h6L16.5 8H20v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  mobile_camera: '<path d="M7 5h10v7H7zM12 12v3M12 15l-4.5 6M12 15l4.5 6M12 15v6"/><circle cx="12" cy="8.5" r="1.7"/>',
  tutor_start: '<path d="M4 17a8 8 0 1 1 16 0M12 17l4.5-5"/><circle cx="12" cy="17" r="1.3"/>', tutor_end: '<path d="M4 17a8 8 0 1 1 16 0M12 17l-3-5M7 21h10"/>',
  red_light_camera: '<rect x="8" y="2.5" width="8" height="19" rx="3"/><circle cx="12" cy="7" r="1.6" fill="currentColor"/><path d="M12 12h.01M12 17h.01"/>',
  police_check: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="m9 12 2.2 2.2L15 10"/>',
  ztl: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5M12 16h.01"/>', accident: '<path d="M4.5 19v-4l2-4.5h11l2 4.5v4zM12 3v4M6.5 4.5l2 2.5M17.5 4.5l-2 2.5"/>',
  hazard: '<path d="M12 4 21.5 20h-19zM12 10v4.5M12 17.3h.01"/>', roadwork: '<path d="M10 4h4l4 14H6zM8.4 10h7.2M7.2 14.5h9.6M3.5 20.5h17"/>',
  congestion: '<rect x="3" y="5" width="8" height="5.5" rx="1.6"/><rect x="13" y="5" width="8" height="5.5" rx="1.6"/><rect x="8" y="13.5" width="8" height="5.5" rx="1.6"/>',
};

const svg = (body: string, size: number) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
export const catSvg = (c: Cat, size = 18) => svg(C[c], size);
export const iconSvg = (n: IconName, size = 18) => svg(P[n], size);

const Svg = ({ body, size }: { body: string; size: number }) => <span class="ico" dangerouslySetInnerHTML={{ __html: svg(body, size) }} />;
export const Icon = ({ n, size = 22 }: { n: IconName; size?: number }) => <Svg body={P[n]} size={size} />;
export const CatIcon = ({ c, size = 22 }: { c: Cat; size?: number }) => <Svg body={C[c]} size={size} />;

/** Freccia di manovra piena, come sui cartelli. La rotonda disegna l'uscita vera. */
export function Arrow({ s, size = 64 }: { s: Pick<Step, 'kind' | 'dir' | 'force' | 'angle'>; size?: number }) {
  const flip = s.dir === 'left' ? 'translate(48 0) scale(-1 1)' : undefined;
  const st = { fill: 'none', stroke: 'currentColor', 'stroke-width': 5.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' } as const;
  const head = (x: number, y: number, deg: number, k = 1) => <path d="M-9 1 0-10 9 1z" transform={`translate(${x} ${y}) rotate(${deg}) scale(${k})`} fill="currentColor" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" />;
  let g;
  if (s.kind === 'arrive' || s.kind === 'via') g = <><path d="M14 42V7" {...st} /><path d="M14 8h22l-5 7.5 5 7.5H14z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" /></>;
  else if (s.kind === 'round') {
    const a = ((s.angle ?? 0) * Math.PI) / 180, x = 24 + 8.5 * Math.sin(a), y = 25 - 8.5 * Math.cos(a), x2 = 24 + 14 * Math.sin(a), y2 = 25 - 14 * Math.cos(a);
    // in senso antiorario, dall'ingresso (in basso) all'uscita
    const big = (((180 - (s.angle ?? 0)) % 360) + 360) % 360 > 180 ? 1 : 0;
    g = <><circle cx="24" cy="25" r="8.5" {...st} opacity=".3" /><path d={`M24 45V33.5A8.5 8.5 0 ${big} 0 ${x} ${y}L${x2} ${y2}`} {...st} />{head(x2, y2, s.angle ?? 0, 0.82)}</>;
  } else if (s.dir === 'uturn') g = <><path d="M34 43V20a10 10 0 0 0-20 0v10" {...st} />{head(14, 31, 180)}</>;
  else if (s.dir === 'straight' || s.kind === 'depart' || s.kind === 'cont') g = <><path d="M24 43V15" {...st} />{head(24, 15, 0)}</>;
  else if (s.kind === 'keep' || s.kind === 'exit' || s.kind === 'ramp' || s.kind === 'merge') g = <g transform={flip}><path d="M16 43V8" {...st} opacity=".3" /><path d="M16 43V34c0-7 14-9 14-17" {...st} />{head(30.5, 16, 12)}</g>;
  else if (s.force === 0) g = <g transform={flip}><path d="M18 43V30L31 17" {...st} />{head(32, 16, 45)}</g>;
  else if (s.force === 2) g = <g transform={flip}><path d="M16 43V11l14 15" {...st} />{head(31, 27, 137)}</g>;
  else g = <g transform={flip}><path d="M15 43V25a7 7 0 0 1 7-7h10" {...st} />{head(32, 18, 90)}</g>;
  return <svg viewBox="0 0 48 48" width={size} height={size} aria-hidden="true">{g}</svg>;
}

export function LaneArrow({ dir }: { dir: string }) {
  const d: Dir = dir.includes('left') ? 'left' : dir.includes('right') ? 'right' : dir === 'uturn' ? 'uturn' : 'straight';
  return <Arrow s={{ kind: d === 'straight' ? 'cont' : 'turn', dir: d, force: dir.startsWith('slight') ? 0 : dir.startsWith('sharp') ? 2 : 1 }} size={30} />;
}
