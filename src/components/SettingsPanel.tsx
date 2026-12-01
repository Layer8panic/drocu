import { useRef, useState } from 'react';
import type { AppSettings, SourceId, ThemeMode } from '../types/navigation';
import { SOURCES, SOURCE_ORDER } from '../adapters/sources';
import type { StatusMap } from '../adapters';
import { exportReports, importReports, loadReports } from '../adapters/localReportsAdapter';

const KIND_LABEL = { live: 'reale', 'live-key': 'reale con chiave', model: 'modello', local: 'locale' } as const;
const STATE_STYLE: Record<string, string> = {
  live: 'bg-ok/20 text-ok',
  model: 'bg-white/10 text-fg-muted',
  error: 'bg-bad/20 text-bad',
  off: 'bg-white/10 text-fg-dim',
  idle: 'bg-white/10 text-fg-dim',
};

interface Props {
  settings: AppSettings;
  update: (p: Partial<AppSettings>) => void;
  status: StatusMap;
  onClose: () => void;
  onDemo: () => void;
}

function Slider({ label, value, min, max, step, unit, onChange }: { label: string; value: number; min: number; max: number; step: number; unit: string; onChange: (v: number) => void }) {
  return (
    <label className="block">
      <div className="flex justify-between text-sm font-semibold">
        <span>{label}</span>
        <span className="tabular-nums">
          {value} {unit}
        </span>
      </div>
      <input type="range" className="w-full accent-accent" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}

export default function SettingsPanel({ settings, update, status, onClose, onDemo }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  const toggle = (id: SourceId) => update({ enabledSources: { ...settings.enabledSources, [id]: !settings.enabledSources[id] } });

  const download = () => {
    const blob = new Blob([exportReports()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `drocu-segnalazioni-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50" onClick={onClose}>
      <div className="glass animate-slideUp h-full w-full max-w-lg overflow-auto !rounded-none p-4 sm:!rounded-l-[22px]" style={{ paddingTop: 'calc(var(--safe-top) + 12px)', paddingBottom: 'calc(var(--safe-bottom) + 12px)' }} onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[26px] font-semibold">Impostazioni</h2>
          <button className="btn-ghost" onClick={onClose} aria-label="Chiudi">✕</button>
        </div>

        <section className="mb-6">
          <div className="label mb-2">Colori mappa</div>
          <div className="flex gap-2">
            {(['day', 'night', 'auto'] as ThemeMode[]).map((t) => (
              <button key={t} className={settings.theme === t ? 'btn-primary flex-1' : 'btn-ghost flex-1'} onClick={() => update({ theme: t })}>
                {t === 'day' ? 'Chiara' : t === 'night' ? 'Scura' : 'Auto'}
              </button>
            ))}
          </div>
        </section>

        <section className="mb-6">
          <div className="label mb-2">Mappa</div>
          <div className="flex gap-2">
            {(['auto', '3d', 'simple'] as const).map((e) => (
              <button key={e} className={settings.mapEngine === e ? 'btn-primary flex-1' : 'btn-ghost flex-1'} onClick={() => update({ mapEngine: e })}>
                {e === 'auto' ? 'Auto' : e === '3d' ? '3D' : 'Semplice'}
              </button>
            ))}
          </div>
          <p className="mt-1 text-xs text-fg-muted">3D: mappa inclinata che ruota con la marcia. Semplice: più leggera, funziona su ogni telefono. Entrambe in alta risoluzione.</p>
        </section>

        <section className="mb-6">
          <div className="label mb-2">Sorgenti</div>
          <label className="mb-3 flex items-start gap-3 rounded-2xl bg-warn/10 p-3 text-sm text-fg">
            <input type="checkbox" className="mt-0.5 h-6 w-6 shrink-0" checked={settings.showSimulated} onChange={(e) => update({ showSimulated: e.target.checked })} />
            <span>
              <b>Dati simulati anche su strada.</b> Waze, Google, Apple, Radarbot, Coyote e Sygic non danno accesso ai loro dati da un sito web.
              Spento (consigliato): su strada vedi solo dati veri; i simulati restano nel percorso demo.
            </span>
          </label>
          <ul className="space-y-2">
            {SOURCE_ORDER.map((id) => {
              const info = SOURCES[id];
              const st = status[id];
              return (
                <li key={id} className="flex items-center gap-3 rounded-2xl bg-white/[0.04] p-3">
                  <input type="checkbox" className="h-6 w-6 shrink-0" checked={settings.enabledSources[id]} onChange={() => toggle(id)} aria-label={info.label} />
                  <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: info.color }} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="font-bold">{info.label}</span>
                      <span className="chip bg-white/[0.08] text-fg-muted">{KIND_LABEL[info.kind]}</span>
                      {st && (
                        <span className={`chip ${STATE_STYLE[st.state]}`}>
                          {st.state === 'live' ? 'ok' : st.state === 'model' ? 'simulato' : st.state === 'error' ? 'errore' : st.state}
                          {st.count ? ` · ${st.count}` : ''}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-fg-muted">{info.specialty}</div>
                    {st?.message && <div className="text-xs text-bad">{st.message}</div>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>

        <section className="mb-6 space-y-3">
          <div className="label">Chiavi API (opzionali)</div>
          <p className="text-xs text-fg-muted">
            Restano solo in questo browser (localStorage). Su GitHub Pages ogni chiave è pubblica: nel pannello del fornitore limita la chiave
            ai referrer <code>https://layer8panic.github.io/*</code> e <code>http://localhost:*</code>.
          </p>
          {(['tomtom', 'here', 'ors'] as const).map((k) => (
            <label key={k} className="block">
              <span className="text-sm font-semibold">{k === 'tomtom' ? 'TomTom (traffico + incidenti + routing)' : k === 'here' ? 'HERE (incidenti)' : 'OpenRouteService (routing)'}</span>
              <input
                type="password"
                autoComplete="off"
                value={settings.apiKeys[k]}
                onChange={(e) => update({ apiKeys: { ...settings.apiKeys, [k]: e.target.value } })}
                className="field mt-1"
                placeholder="lascia vuoto per usare i dati di riserva"
              />
            </label>
          ))}
        </section>

        <section className="mb-6 space-y-4">
          <div className="label">Avvisi e motore</div>
          <Slider label="Raggio deduplicazione" value={settings.dedupRadiusM} min={20} max={300} step={10} unit="m" onChange={(v) => update({ dedupRadiusM: v })} />
          <Slider label="Direzione max per fondere" value={settings.maxHeadingDiffDeg} min={30} max={180} step={10} unit="°" onChange={(v) => update({ maxHeadingDiffDeg: v })} />
          <Slider label="Tolleranza limite" value={settings.speedToleranceKmh} min={0} max={20} step={1} unit="km/h" onChange={(v) => update({ speedToleranceKmh: v })} />
          <Slider label="Soglia fuori percorso" value={settings.offRouteThresholdM} min={20} max={150} step={5} unit="m" onChange={(v) => update({ offRouteThresholdM: v })} />
          <Slider label="Penalità per avviso (meta-routing)" value={settings.alertPenaltyS} min={0} max={180} step={10} unit="s" onChange={(v) => update({ alertPenaltyS: v })} />
          <Slider label="Velocità voce" value={settings.voiceRate} min={0.7} max={1.5} step={0.05} unit="×" onChange={(v) => update({ voiceRate: v })} />
          <label className="block">
            <span className="text-sm font-semibold">Distanze preavviso vocale (m, separate da virgola)</span>
            <input
              defaultValue={settings.announceDistancesM.join(', ')}
              onBlur={(e) => {
                const list: number[] = String(e.target.value)
                  .split(/[,;\s]+/)
                  .map(Number)
                  .filter((n) => n >= 50 && n <= 3000);
                if (list.length) update({ announceDistancesM: Array.from(new Set(list)).sort((a, b) => b - a) });
              }}
              className="field mt-1"
            />
          </label>
        </section>

        <section className="mb-6 space-y-4">
          <div className="label">Veicolo elettrico</div>
          <Slider label="Batteria" value={settings.evBatteryKwh} min={20} max={120} step={1} unit="kWh" onChange={(v) => update({ evBatteryKwh: v })} />
          <Slider label="Carica alla partenza" value={settings.evStartSocPct} min={10} max={100} step={5} unit="%" onChange={(v) => update({ evStartSocPct: v })} />
        </section>

        <section className="mb-6 space-y-2">
          <div className="label">Le tue segnalazioni ({loadReports().length} attive)</div>
          <div className="flex gap-2">
            <button className="btn-ghost flex-1" onClick={download}>Esporta JSON</button>
            <button className="btn-ghost flex-1" onClick={() => fileRef.current?.click()}>Importa JSON</button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              try {
                const n = importReports(await f.text());
                setNote(`Importate ${n} segnalazioni.`);
              } catch {
                setNote('File non valido.');
              }
              e.target.value = '';
            }}
          />
          {note && <div className="text-sm font-semibold">{note}</div>}
        </section>

        <section className="mb-6 space-y-2">
          <div className="label">Prova senza muoverti</div>
          <button className="btn-ghost w-full" onClick={onDemo}>
            Apri il percorso di prova (Firenze → Barberino)
          </button>
          <p className="text-xs text-fg-muted">Serve per provare voce, Tutor e avvisi con il simulatore. Contiene dati di esempio.</p>
        </section>

        <p className="pb-6 text-xs text-fg-dim">
          Drocu è un assistente: il limite che conta è quello dei cartelli. Imposta il percorso da fermo e lascia le segnalazioni al passeggero.
        </p>
      </div>
    </div>
  );
}
