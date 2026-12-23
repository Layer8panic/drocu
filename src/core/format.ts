import type { Cat, Goal, Source, Step } from './types.ts';

export const it = (n: number, d = 0) => n.toFixed(d).replace('.', ',');

export function fmtDist(m: number): string {
  if (m < 1000) return `${Math.max(0, Math.round(m / 10) * 10)} m`;
  return `${it(m / 1000, m < 10_000 ? 1 : 0)} km`;
}
export function fmtTime(s: number): string {
  const m = Math.max(0, Math.round(s / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}
export const clock = (ms: number) => new Date(ms).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });

export const LEVEL = ['', 'gialla', 'arancione', 'rossa'] as const;
export function sayDist(m: number): string {
  if (m >= 950) {
    const km = Math.round(m / 100) / 10;
    if (km === 1) return 'un chilometro';
    return `${String(km >= 3 ? Math.round(km) : km).replace('.', ' virgola ')} chilometri`;
  }
  return `${m >= 200 ? Math.round(m / 50) * 50 : Math.max(10, Math.round(m / 10) * 10)} metri`;
}

/** "SP8" detto come lo direbbe una persona. */
export function sayRoad(s: string): string {
  return s
    .replace(/\bSS\.? ?(\d+)/g, 'statale $1')
    .replace(/\bSP\.? ?(\d+)/g, 'provinciale $1')
    .replace(/\bSR\.? ?(\d+)/g, 'regionale $1')
    .replace(/\bA ?(\d+)\b/g, 'A $1')
    .replace(/\bE ?\d+\b/g, '')
    .replace(/\bRA ?(\d+)/g, 'raccordo $1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export const CAT: Record<Cat, { name: string; say: string; tone: 'red' | 'amber' | 'blue' | 'violet' }> = {
  fixed_camera: { name: 'Autovelox fisso', say: 'autovelox fisso', tone: 'red' },
  mobile_camera: { name: 'Autovelox mobile', say: 'autovelox mobile', tone: 'red' },
  tutor_start: { name: 'Inizio Tutor', say: 'inizio Tutor', tone: 'amber' },
  tutor_end: { name: 'Fine Tutor', say: 'fine Tutor', tone: 'amber' },
  red_light_camera: { name: 'Semaforo con telecamera', say: 'semaforo con telecamera', tone: 'red' },
  police_check: { name: 'Pattuglia', say: 'pattuglia', tone: 'blue' },
  ztl: { name: 'Zona a traffico limitato', say: 'zona a traffico limitato', tone: 'violet' },
  accident: { name: 'Incidente', say: 'incidente', tone: 'red' },
  hazard: { name: 'Pericolo', say: 'pericolo', tone: 'amber' },
  roadwork: { name: 'Lavori in corso', say: 'lavori in corso', tone: 'amber' },
  congestion: { name: 'Coda', say: 'coda', tone: 'red' },
};
export const SOURCE: Record<Source, string> = { osm: 'OpenStreetMap', tomtom: 'TomTom', here: 'HERE', user: 'Segnalato da te', demo: 'Esempio' };

export const GOAL: Record<Goal, { name: string; hint: string }> = {
  fast: { name: 'Veloce', hint: 'Meno tempo, traffico compreso' },
  short: { name: 'Corto', hint: 'Meno chilometri' },
  eco: { name: 'Economico', hint: 'Costa meno di carburante o ricarica' },
  easy: { name: 'Semplice', hint: 'Meno svolte e meno città' },
  safe: { name: 'Sicuro', hint: 'Meno extraurbane strette e curve brusche' },
  smooth: { name: 'Scorrevole', hint: 'Più strade principali, fondo migliore' },
};

const ORD = ['', 'prima', 'seconda', 'terza', 'quarta', 'quinta', 'sesta', 'settima', 'ottava'];
const side = (s: Step) => (s.dir === 'left' ? 'sinistra' : 'destra');

/** Istruzione in italiano. `voice` = versione da leggere ad alta voce. */
export function instruction(s: Step, voice = false): string {
  const goal = s.toward ? `direzione ${s.toward}` : '';
  const road = voice ? sayRoad(s.road) : s.road;
  const on = road ? ` ${/^(a|statale|provinciale|regionale|raccordo|via|viale|corso|piazza|strada|largo|vicolo|lungarno)\b/i.test(road) ? 'in' : 'su'} ${road}` : '';
  const per = road ? ` per ${road}` : '';
  const tail = goal ? `, ${goal}` : on;
  const to = goal ? `, ${goal}` : s.stay && road ? `, resta su ${road}` : per;
  switch (s.kind) {
    case 'depart': return `Parti${on}`;
    case 'arrive': return 'Sei arrivato';
    case 'via': return s.road ? `Sei alla tappa: ${s.road}` : 'Sei alla tappa';
    case 'round': return `Alla rotonda ${s.exit ? `prendi la ${voice ? ORD[s.exit] ?? s.exit : `${s.exit}ª`} uscita` : 'prosegui'}${to}`;
    case 'exit': return `${s.dir === 'left' ? 'Esci a sinistra' : 'Prendi l’uscita'}${s.ref && !goal ? ` ${s.ref}` : ''}${to}`;
    case 'ramp': return `Prendi la rampa${s.dir === 'straight' ? '' : ` a ${side(s)}`}${to}`;
    case 'keep': return `${s.dir === 'straight' ? 'Vai dritto' : `Tieni la ${side(s)}`}${to}`;
    case 'merge': return `Immettiti${goal ? tail : on}`;
    case 'ferry': return `Imbarcati sul traghetto${on}`;
    case 'stairs': return 'Prendi le scale';
    case 'escalator': return 'Prendi la scala mobile';
    case 'lift': return 'Prendi l’ascensore';
    case 'cont': return `Continua${tail}`;
    default:
      if (s.dir === 'uturn') return 'Fai inversione';
      if (s.dir === 'straight') return `Continua${tail}`;
      return `${s.force === 0 ? 'Svolta leggermente' : s.force === 2 ? 'Svolta stretto' : 'Svolta'} a ${side(s)}${tail}`;
  }
}

/** Versione corta per "poi…": senza nomi di strada. */
export function brief(s: Step): string {
  const t = s.kind === 'arrive' ? 'sei arrivato' : instruction({ ...s, road: '', ref: undefined, toward: undefined, stay: false }, true);
  return t.charAt(0).toLowerCase() + t.slice(1);
}
