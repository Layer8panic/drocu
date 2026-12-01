import type { RouteAlert, VehicleProfile } from '../types/navigation';
import { CATEGORY_LABEL, sourcesLabel } from '../adapters/sources';
import { limitFor } from '../engine/alertEngine';

/* ------------------------------------------------------------------ */
/* Sblocco audio: i browser mobili lo permettono solo dopo un tap       */
/* ------------------------------------------------------------------ */

let ctx: AudioContext | null = null;
let unlocked = false;

export function isAudioUnlocked() {
  return unlocked;
}

export function unlockAudio() {
  if (unlocked) return;
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (AC) {
      ctx = ctx ?? new AC();
      void ctx.resume();
      // buffer muto: su iOS è quello che sblocca davvero l'uscita
      const b = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = b;
      src.connect(ctx.destination);
      src.start(0);
    }
    if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      window.speechSynthesis.speak(u);
    }
    unlocked = true;
  } catch {
    /* nessun audio disponibile */
  }
}

/* ------------------------------------------------------------------ */
/* Beep sintetizzato (nessun mp3)                                       */
/* ------------------------------------------------------------------ */

export type BeepKind = 'overspeed' | 'alert' | 'tutor';

const BEEPS: Record<BeepKind, { f: number[]; dur: number; type: OscillatorType }> = {
  overspeed: { f: [880, 1320], dur: 0.14, type: 'square' },
  alert: { f: [660, 990], dur: 0.12, type: 'sine' },
  tutor: { f: [520, 520, 780], dur: 0.12, type: 'triangle' },
};

export function beep(kind: BeepKind, volume = 0.25) {
  if (!ctx || !unlocked) return;
  const spec = BEEPS[kind];
  let t = ctx.currentTime + 0.01;
  for (const f of spec.f) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = spec.type;
    osc.frequency.setValueAtTime(f, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + spec.dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + spec.dur + 0.02);
    t += spec.dur + 0.05;
  }
}

/** Allarme velocità con cooldown: non suona a raffica. */
export class OverspeedAlarm {
  private lastAt = 0;
  constructor(private cooldownMs = 3500) {}
  check(speedKmh: number, limitKmh: number | null, toleranceKmh: number, muted: boolean): boolean {
    if (limitKmh === null) return false;
    const over = speedKmh > limitKmh + toleranceKmh;
    if (over && !muted && Date.now() - this.lastAt > this.cooldownMs) {
      this.lastAt = Date.now();
      beep('overspeed');
    }
    return over;
  }
}

/* ------------------------------------------------------------------ */
/* Coda vocale con priorità e anti-spam                                 */
/* ------------------------------------------------------------------ */

export interface SpeechItem {
  key: string;
  text: string;
  priority: number; // più alto = più urgente
}

/** Voci italiane installate sul telefono (su iPhone: Impostazioni > Accessibilità > Contenuto letto > Voci). */
const quality = (v: SpeechSynthesisVoice) => (/premium/i.test(v.name + v.voiceURI) ? 0 : /enhanced|migliorat/i.test(v.name + v.voiceURI) ? 1 : 2);

/** Solo voci italiane, e solo le migliori: se ci sono Premium/Migliorate, le altre spariscono. */
export function italianVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const it = window.speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().replace('_', '-').startsWith('it'));
  const seen = new Set<string>();
  const unique = it.filter((v) => (seen.has(v.name) ? false : (seen.add(v.name), true)));
  const top = Math.min(...unique.map(quality));
  return unique.filter((v) => quality(v) === top).sort((a, b) => a.name.localeCompare(b.name));
}

/** La voce italiana migliore installata. */
export function bestItalianVoice(): SpeechSynthesisVoice | null {
  return italianVoices()[0] ?? null;
}

export function previewVoice(uri: string, rate: number) {
  if (!('speechSynthesis' in window)) return;
  unlockAudio();
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance('Tra 400 metri autovelox, limite 90. Destra 3 lunga, e sinistra 2 stringe.');
  u.lang = 'it-IT';
  u.rate = rate;
  const v = window.speechSynthesis.getVoices().find((x) => x.voiceURI === uri);
  if (v) u.voice = v;
  window.speechSynthesis.speak(u);
}

export class SpeechQueue {
  private queue: SpeechItem[] = [];
  private speaking = false;
  private lastSaid = new Map<string, number>();
  private voice: SpeechSynthesisVoice | null = null;
  muted = false;
  rate = 1.05;
  private wanted = '';

  /** Imposta la voce scelta dall'utente (voiceURI). Vuota = la migliore italiana disponibile. */
  setVoice(uri: string) {
    this.wanted = uri;
    if (!this.supported) return;
    const v = window.speechSynthesis.getVoices().find((x) => x.voiceURI === uri);
    if (v) this.voice = v;
  }

  constructor(private repeatCooldownMs = 45_000) {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const pick = () => {
        const voices = window.speechSynthesis.getVoices();
        const chosen = this.wanted ? voices.find((x) => x.voiceURI === this.wanted) : undefined;
        if (chosen) {
          this.voice = chosen;
          return;
        }
        this.voice = bestItalianVoice() ?? voices.find((v) => v.lang?.startsWith('it')) ?? null;
      };
      pick();
      window.speechSynthesis.addEventListener?.('voiceschanged', pick);
    }
  }

  get supported() {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  say(item: SpeechItem) {
    if (this.muted || !this.supported) return;
    const last = this.lastSaid.get(item.key);
    if (last && Date.now() - last < this.repeatCooldownMs) return;
    if (this.queue.some((q) => q.key === item.key)) return;
    this.queue.push(item);
    this.queue.sort((a, b) => b.priority - a.priority);
    // massimo 3 in coda: i vecchi annunci perdono senso mentre si guida
    if (this.queue.length > 3) this.queue.length = 3;
    // un avviso molto urgente interrompe quello in corso se meno importante
    if (this.speaking && item.priority >= 9 && this.current && this.current.priority < item.priority) {
      window.speechSynthesis.cancel();
    }
    this.pump();
  }

  private current: SpeechItem | null = null;

  private pump() {
    if (this.speaking || !this.queue.length) return;
    const item = this.queue.shift()!;
    this.current = item;
    this.speaking = true;
    this.lastSaid.set(item.key, Date.now());
    const u = new SpeechSynthesisUtterance(item.text);
    u.lang = 'it-IT';
    u.rate = this.rate;
    if (this.voice) u.voice = this.voice;
    const done = () => {
      this.speaking = false;
      this.current = null;
      setTimeout(() => this.pump(), 250);
    };
    u.onend = done;
    u.onerror = done;
    // Chrome Android a volte non chiama onend: rete di sicurezza
    setTimeout(() => {
      if (this.current === item) done();
    }, 9000);
    window.speechSynthesis.speak(u);
  }

  clear() {
    this.queue = [];
    if (this.supported) window.speechSynthesis.cancel();
    this.speaking = false;
    this.current = null;
  }
}

/* ------------------------------------------------------------------ */
/* Testi degli annunci                                                  */
/* ------------------------------------------------------------------ */

const PRIORITY: Record<RouteAlert['category'], number> = {
  mobile_camera: 9,
  fixed_camera: 9,
  tutor_start: 9,
  red_light_camera: 8,
  ztl: 8,
  accident: 8,
  police_check: 7,
  hazard: 7,
  tutor_end: 6,
  roadwork: 6,
  congestion: 5,
};

function roundDistance(m: number): number {
  if (m >= 1000) return Math.round(m / 100) * 100;
  if (m >= 200) return Math.round(m / 50) * 50;
  return Math.max(10, Math.round(m / 10) * 10);
}

function spokenDistance(m: number): string {
  const r = roundDistance(m);
  if (r >= 1000) {
    const km = (r / 1000).toString().replace('.', ' virgola ');
    return `${km} chilometri`;
  }
  return `${r} metri`;
}

export function alertSpeech(alert: RouteAlert, distanceM: number, profile: VehicleProfile): SpeechItem {
  const label = CATEGORY_LABEL[alert.category].toLowerCase();
  const lim = limitFor(alert.speedLimitKmh, profile);
  const src = alert.sources.filter((s) => s !== 'demo');
  const by = src.length ? `, segnalato da ${sourcesLabel(src)}` : '';
  const limTxt = lim ? `, limite ${lim}` : '';
  let text = `Tra ${spokenDistance(distanceM)} ${label}${by}${limTxt}`;
  if (alert.category === 'tutor_start') text = `Tra ${spokenDistance(distanceM)} inizio tratto Tutor${limTxt}. Controllo velocità media${by}`;
  if (alert.category === 'tutor_end') text = `Tra ${spokenDistance(distanceM)} fine tratto Tutor`;
  if (alert.category === 'ztl') text = `Attenzione: tra ${spokenDistance(distanceM)} varco ZTL${by}. Verifica l'autorizzazione`;
  return { key: `${alert.id}:${roundDistance(distanceM)}`, text, priority: PRIORITY[alert.category] };
}
