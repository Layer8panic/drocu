import { useCallback, useEffect, useState } from 'react';
import type { AppSettings } from '../types/navigation';
import { loadSettings, saveSettings } from '../services/settings';

export function useSettings() {
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  useEffect(() => saveSettings(settings), [settings]);
  const update = useCallback((patch: Partial<AppSettings>) => setSettings((s) => ({ ...s, ...patch })), []);
  return { settings, update, setSettings };
}

/** Giorno/notte: in automatico notte tra le 19:30 e le 6:30 (o se il sistema è in tema scuro di sera). */
export function useIsNight(theme: AppSettings['theme']): boolean {
  const calc = () => {
    if (theme === 'day') return false;
    if (theme === 'night') return true;
    const d = new Date();
    const h = d.getHours() + d.getMinutes() / 60;
    return h >= 19.5 || h < 6.5;
  };
  const [night, setNight] = useState(calc);
  useEffect(() => {
    setNight(calc());
    const t = setInterval(() => setNight(calc()), 60_000);
    return () => clearInterval(t);
  }, [theme]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    document.documentElement.classList.toggle('dark', night);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', night ? '#000000' : '#0b1220');
  }, [night]);
  return night;
}
