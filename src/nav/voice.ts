/** Voce e suoni. Su iPhone si sbloccano solo dopo un tocco. */
import { isWho, line } from './recorded.ts';

let ctx: AudioContext | null = null;
let spoke = false;

/** Va chiamata dentro un tocco completo (click): Safari ignora l'inizio del tocco. */
export function unlock() {
  try {
    ctx ??= new AudioContext();
    if (ctx.state !== 'running') void ctx.resume();
    if (!has || spoke) return;
    spoke = true;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
  } catch {
    /* niente audio */
  }
}

/** Al rientro nell'app l'audio di Safari resta interrotto finché non lo si riprende. */
export function resume() {
  if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => {});
}

const TONES = { over: [[880, 0.12], [1320, 0.12]], alert: [[660, 0.1], [990, 0.14]], tutor: [[520, 0.1], [520, 0.1], [780, 0.14]], turn: [[740, 0.08]] } as const;
export type Tone = keyof typeof TONES;

export function beep(kind: Tone) {
  if (!ctx) return;
  if (ctx.state !== 'running') void ctx.resume();
  let t = ctx.currentTime + 0.01;
  for (const [f, d] of TONES[kind]) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = kind === 'over' ? 'square' : 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(kind === 'over' ? 0.16 : 0.3, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + d + 0.02);
    t += d + 0.04;
  }
}

const has = typeof speechSynthesis !== 'undefined';
/** Le voci "eloquence" sono quelle robotiche che Safari mette in cima all'elenco. */
const robot = (v: SpeechSynthesisVoice) => /eloquence/i.test(v.voiceURI) || /^(eddy|flo|grandma|grandpa|nonn[ao]|reed|rocko|sandy|shelley)\b/i.test(v.name);
const quality = (v: SpeechSynthesisVoice) => (robot(v) ? 3 : /premium/i.test(v.name + v.voiceURI) ? 0 : /enhanced|migliorat|natural/i.test(v.name + v.voiceURI) ? 1 : 2);
const known = (s: SpeechSynthesisVoice[]) => s.filter((v, i) => !/alice/i.test(v.name + v.voiceURI) && s.findIndex((x) => x.voiceURI === v.voiceURI) === i);
/** Voci italiane del telefono, le migliori davanti. Alice non c'è: chi usa Drocu non la vuole. */
export function voices(): SpeechSynthesisVoice[] {
  return has ? known(speechSynthesis.getVoices().filter((v) => /^it/i.test(v.lang))).sort((a, b) => quality(a) - quality(b) || a.name.localeCompare(b.name)) : [];
}
/** Tutte le altre: leggono l'italiano con il loro accento. */
export function foreign(): SpeechSynthesisVoice[] {
  return has ? known(speechSynthesis.getVoices().filter((v) => !/^it/i.test(v.lang))).sort((a, b) => a.lang.localeCompare(b.lang) || quality(a) - quality(b)) : [];
}
export const about = (v: SpeechSynthesisVoice) => (robot(v) ? 'sintetica' : ['alta qualità', 'migliorata', v.localService ? 'del telefono' : 'serve la rete'][quality(v)]);

interface Item { text: string; p: number; at: number }
let queue: Item[] = [];
let now: Item | null = null;
/** la frase in corso va tenuta da parte: Safari altrimenti la butta via a metà e resta muto */
let talking: SpeechSynthesisUtterance | null = null;
let cut: (() => void) | null = null;
export const voice = { uri: 'sara', rate: 1, muted: false };

/** Su iPhone l'audio dei siti tace con il tasto silenzioso: così parla lo stesso, come un navigatore vero. */
export function loud(on: boolean) {
  const a = (navigator as { audioSession?: { type: string } }).audioSession;
  if (a) a.type = on ? 'playback' : 'auto';
}

/** I messaggi vecchi scadono: una svolta detta in ritardo è peggio di una non detta. */
const LIFE = 7000;

export function say(text: string, p = 5) {
  if (voice.muted) return;
  queue.push({ text, p, at: Date.now() });
  queue.sort((a, b) => b.p - a.p || a.at - b.at);
  queue = queue.slice(0, 3);
  if (now && p >= 9 && now.p < p - 1) cut?.();
  pump();
}

function pump() {
  if (now) return;
  queue = queue.filter((x) => Date.now() - x.at < LIFE);
  const it = queue.shift();
  if (!it) return;
  now = it;
  const done = () => {
    if (now !== it) return;
    now = talking = cut = null;
    setTimeout(pump, 120);
  };
  cut = done;
  if (!isWho(voice.uri) || !ctx) return phone(it, done);
  void line(ctx, voice.uri, it.text).catch(() => null).then((list) => {
    if (now !== it) return;
    if (list) play(list, done);
    else phone(it, done);
  });
}

function play(list: AudioBuffer[], done: () => void) {
  const c = ctx!;
  if (c.state !== 'running') void c.resume();
  let t = c.currentTime + 0.03;
  const src = list.map((b) => {
    const s = c.createBufferSource();
    s.buffer = b;
    s.connect(c.destination);
    s.start(t);
    t += b.duration + 0.03;
    return s;
  });
  src[src.length - 1].onended = done;
  cut = () => {
    for (const s of src) s.stop();
    done();
  };
  setTimeout(done, (t - c.currentTime) * 1000 + 1500);
}

/** Riserva: una voce del telefono. Se c'è solo Alice si resta in silenzio, parlano schermo e suoni. */
function phone(it: Item, done: () => void) {
  const v = voices(), pick = [...v, ...foreign()].find((x) => x.voiceURI === voice.uri) ?? v[0];
  if (!pick) return done();
  const u = new SpeechSynthesisUtterance(it.text);
  u.lang = pick.lang;
  u.rate = voice.rate;
  u.voice = pick;
  cut = () => {
    speechSynthesis.cancel();
    done(); // Safari non sempre avvisa che ha smesso
  };
  u.onend = u.onerror = done;
  setTimeout(done, 2500 + it.text.length * 110); // Safari ogni tanto si dimentica di dire che ha finito
  talking = u;
  speechSynthesis.resume(); // dopo una telefonata o un cambio di app resta in pausa
  speechSynthesis.speak(talking);
}

export function hush() {
  queue = [];
  const c = cut;
  now = talking = cut = null;
  c?.();
}
