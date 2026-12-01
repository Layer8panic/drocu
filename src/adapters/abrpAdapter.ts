import type { EvEstimate, NavRoute } from '../types/navigation';
import { snapToRoute } from '../engine/geoMath';
import { seedFrom, seededRng } from './http';
import { fetchChargers } from './overpassAdapter';
import type { AdapterContext, NavigationDataAdapter } from './types';

/**
 * Modello ABRP: consumo stimato in base a velocità media e dislivello,
 * colonnine reali da OpenStreetMap (se raggiungibile) altrimenti simulate.
 */
export function estimateEv(route: NavRoute, batteryKwh: number, startSocPct: number, gainM: number): Omit<EvEstimate, 'chargers' | 'source'> {
  const km = route.distanceM / 1000;
  const avgKmh = route.durationS > 0 ? (route.distanceM / route.durationS) * 3.6 : 60;
  // ~15 kWh/100 km a 70 km/h, cresce con il quadrato della velocità (aerodinamica)
  const kwhPer100 = 11 + 4 * (avgKmh / 70) ** 2;
  const climbKwh = (gainM * 2000 * 9.81) / 3.6e6 / 0.9; // massa 2 t, rendimento 90%
  const regenKwh = climbKwh * 0.35;
  const consumptionKwh = (km * kwhPer100) / 100 + climbKwh - regenKwh;
  const arrivalSocPct = Math.round(startSocPct - (consumptionKwh / batteryKwh) * 100);
  return { consumptionKwh: Math.round(consumptionKwh * 10) / 10, kwhPer100: Math.round(kwhPer100 * 10) / 10, arrivalSocPct };
}

export const abrpModel: NavigationDataAdapter = {
  id: 'abrp',
  isAvailable: (s) => s.enabledSources.abrp && s.profile === 'ev',
  isLive: () => false,
  async enrichRoute(route, ctx: AdapterContext) {
    const rnd = seededRng(seedFrom(route.id, route.distanceM));
    // dislivello simulato: 3-9 m per km (nessuna API altimetrica gratuita via CORS affidabile)
    const gainM = Math.round((route.distanceM / 1000) * (3 + rnd() * 6));
    const base = estimateEv(route, ctx.settings.evBatteryKwh, ctx.settings.evStartSocPct, gainM);
    let chargers: EvEstimate['chargers'] = [];
    let source: EvEstimate['source'] = 'abrp';
    if (ctx.settings.enabledSources.osm && !route.isDemo) {
      try {
        const raw = await fetchChargers(route, ctx);
        chargers = raw
          .map((c) => {
            const snap = snapToRoute(c.coordinates, route.geometry, route.cumulative);
            return snap ? { ...c, distanceAlongM: snap.distanceAlongM } : null;
          })
          .filter((c): c is NonNullable<typeof c> => !!c)
          .sort((a, b) => a.distanceAlongM - b.distanceAlongM);
        source = 'osm';
      } catch {
        /* rete o rate-limit: si passa al modello */
      }
    }
    if (!chargers.length && (route.isDemo || ctx.settings.showSimulated)) {
      for (let d = 35_000 + rnd() * 10_000; d < route.distanceM; d += 40_000 + rnd() * 20_000) {
        const i = route.cumulative.findIndex((c) => c >= d);
        if (i < 0) break;
        chargers.push({ coordinates: route.geometry[i], name: 'Area di ricarica (simulata)', distanceAlongM: d, powerKw: rnd() < 0.5 ? 150 : 50 });
      }
      source = 'abrp';
    }
    return { ev: { ...base, chargers, source }, elevationGainM: gainM };
  },
};
