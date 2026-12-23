/** Voce "Riccardo" (Piper, archivio M-AILABS): si scarica una volta e poi funziona anche senza rete. */
import { signal } from '@preact/signals';
import espeakUrl from '../../node_modules/espeak-ng/dist/espeak-ng.wasm?url';
import ortUrl from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import type { Init } from './speaker.worker.ts';

const CACHE = 'drocu-voce', MODEL = './data/voce/riccardo.onnx', MAP = './data/voce/riccardo.json';
const FILES = [MODEL, MAP, ortUrl, espeakUrl];
export const RATE = 16_000;
export const MB = 55;
export const state = signal<'no' | 'down' | 'load' | 'ready' | 'error'>('no');
export const progress = signal(0);

let w: Worker | null = null, n = 0;
const wait = new Map<number, (p: Float32Array | null) => void>();
const done = new Map<string, Float32Array>();

/** Accende la voce se è già sul telefono. */
export async function wake(): Promise<void> {
  if (w || !('caches' in globalThis)) return;
  try {
    const c = await caches.open(CACHE);
    const r = await Promise.all(FILES.map((f) => c.match(f)));
    if (r.some((x) => !x) || w) return;
    state.value = 'load';
    const [model, map, ort, espeak] = await Promise.all([r[0]!.arrayBuffer(), r[1]!.json(), r[2]!.arrayBuffer(), r[3]!.arrayBuffer()]);
    w = new Worker(new URL('./speaker.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = ({ data: d }: MessageEvent<{ ready?: true; id?: number; pcm?: Float32Array; error?: string }>) => {
      if (d.ready) state.value = 'ready';
      else if (d.id) {
        wait.get(d.id)?.(d.pcm ?? null);
        wait.delete(d.id);
      } else off();
    };
    w.onerror = off;
    const init: Init = { model, map, ort, espeak };
    w.postMessage({ init }, [model, ort, espeak]);
  } catch {
    off();
  }
}
function off() {
  w?.terminate();
  w = null;
  state.value = 'error';
  for (const f of wait.values()) f(null);
  wait.clear();
}

export async function download(): Promise<void> {
  if (state.value === 'down') return;
  state.value = 'down';
  progress.value = 0;
  try {
    const c = await caches.open(CACHE);
    let got = 0;
    for (const f of FILES) {
      const r = await fetch(f);
      if (!r.ok || !r.body) throw new Error(`${r.status}`);
      const parts: Uint8Array<ArrayBuffer>[] = [];
      for (const rd = r.body.getReader(); ; ) {
        const { done: end, value } = await rd.read();
        if (end) break;
        parts.push(value);
        got += value.length;
        progress.value = Math.min(0.99, got / (MB * 1e6));
      }
      await c.put(f, new Response(new Blob(parts), { headers: { 'Content-Type': r.headers.get('content-type') ?? '' } }));
    }
    void navigator.storage?.persist?.();
    await wake();
  } catch {
    state.value = 'error';
  }
}

/** Audio grezzo della frase, o null se la voce non c'è o ci mette troppo. */
export function synth(text: string, len: number, ms = 3000): Promise<Float32Array | null> {
  const key = `${len.toFixed(2)}|${text}`, old = done.get(key);
  if (old) return Promise.resolve(old);
  if (!w || state.value !== 'ready') return Promise.resolve(null);
  return new Promise((ok) => {
    const id = ++n, t = setTimeout(() => ok(null), ms);
    wait.set(id, (p) => {
      clearTimeout(t);
      if (p) {
        done.set(key, p);
        if (done.size > 40) done.delete(done.keys().next().value!);
      }
      ok(p);
    });
    w!.postMessage({ id, text, len });
  });
}
