import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { Cat, Settings } from '../core/types.ts';
import { CAT } from '../core/format.ts';
import * as S from '../nav/state.ts';
import type { IconName } from './icons.tsx';
import { CatIcon, Icon } from './icons.tsx';

/** Altitudine e temperatura nel punto in cui sei. */
export function HereChip() {
  const { alt, temp } = S.here.value;
  if (alt === null && temp === null) return null;
  const cold = temp !== null && temp <= 3;
  return (
    <div class={`here ${cold ? 'cold' : ''}`}>
      {alt !== null && <span aria-label="Altitudine"><Icon n="peak" size={18} />{Math.round(alt)} m</span>}
      {temp !== null && <span aria-label="Temperatura"><Icon n={cold ? 'flake' : 'temp'} size={18} />{Math.round(temp) || 0}°</span>}
    </div>
  );
}

export function Btn({ n, label, onClick, tone, big }: { n: IconName; label: string; onClick: () => void; tone?: 'gold' | 'red' | 'plain'; big?: boolean }) {
  return <button type="button" class={`round ${tone ?? ''} ${big ? 'big' : ''}`} onClick={onClick} aria-label={label}><Icon n={n} size={big ? 28 : 23} /></button>;
}

/** Cartello tondo. Tratteggiato quando il limite è dedotto e non scritto in mappa. */
export function Limit({ v, guess, size = 64 }: { v: number | null; guess?: boolean; size?: number }) {
  return (
    <div class={`limit ${guess ? 'guess' : ''}`} style={{ '--s': `${size}px` }} role="img" aria-label={v === null ? 'Limite sconosciuto' : `Limite ${v}${guess ? ', stimato' : ''}`}>
      <span class={v !== null && v > 99 ? 'three' : ''}>{v ?? '–'}</span>
    </div>
  );
}

export const CatBadge = ({ c, size = 40 }: { c: Cat; size?: number }) => <span class={`badge ${CAT[c].tone}`} style={{ '--s': `${size}px` }}><CatIcon c={c} size={size * 0.56} /></span>;

export function Sheet({ title, onClose, children, full }: { title: string; onClose: () => void; children: ComponentChildren; full?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', k);
    return () => {
      removeEventListener('keydown', k);
      before?.focus?.();
    };
  }, []);
  return (
    <div class="veil" onClick={onClose}>
      <div class={`sheet ${full ? 'full' : ''}`} ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header><h2>{title}</h2><Btn n="close" label="Chiudi" onClick={onClose} /></header>
        <div class="scroll">{children}</div>
      </div>
    </div>
  );
}

export function Switch({ label, hint, on, set }: { label: string; hint?: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <button class="row switch" role="switch" aria-checked={on} onClick={() => set(!on)}>
      <span class="grow"><b>{label}</b>{hint && <small>{hint}</small>}</span><i />
    </button>
  );
}
export function Seg<T extends string | number>({ label, value, options, set }: { label: string; value: T; options: [T, string][]; set: (v: T) => void }) {
  return (
    <div class="field">
      <b>{label}</b>
      <div class="seg" role="radiogroup" aria-label={label}>{options.map(([v, t]) => <button key={v} role="radio" aria-checked={v === value} onClick={() => set(v)}>{t}</button>)}</div>
    </div>
  );
}
export function Slide({ label, value, min, max, step, show, set }: { label: string; value: number; min: number; max: number; step: number; show: (v: number) => string; set: (v: number) => void }) {
  return (
    <label class="field">
      <span class="split"><b>{label}</b><output>{show(value)}</output></span>
      <input type="range" min={min} max={max} step={step} value={value} onInput={(e) => set(Number(e.currentTarget.value))} />
    </label>
  );
}
export const FUEL: Record<Settings['fuel'], string> = { benzina: 'Benzina', gasolio: 'Diesel', gpl: 'GPL', metano: 'Metano' };
