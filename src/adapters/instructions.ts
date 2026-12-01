import type { ManeuverType } from '../types/navigation';

const MOD: Record<string, string> = {
  left: 'a sinistra',
  'slight left': 'leggermente a sinistra',
  'sharp left': 'nettamente a sinistra',
  right: 'a destra',
  'slight right': 'leggermente a destra',
  'sharp right': 'nettamente a destra',
  straight: 'dritto',
  uturn: 'inversione a U',
};

export function normalizeManeuver(type: string): ManeuverType {
  switch (type) {
    case 'depart':
    case 'turn':
    case 'continue':
    case 'merge':
    case 'on ramp':
    case 'off ramp':
    case 'fork':
    case 'arrive':
      return type;
    case 'roundabout':
    case 'rotary':
    case 'roundabout turn':
    case 'exit roundabout':
    case 'exit rotary':
      return 'roundabout';
    case 'new name':
    case 'notification':
      return 'continue';
    case 'end of road':
      return 'turn';
    default:
      return 'other';
  }
}

/** Istruzione in italiano a partire da tipo/modificatore OSRM. */
export function italianInstruction(type: ManeuverType, modifier: string | undefined, road: string, exit?: number): string {
  const on = road ? ` su ${road}` : '';
  const dir = modifier ? MOD[modifier] ?? '' : '';
  switch (type) {
    case 'depart':
      return `Parti${on}`;
    case 'arrive':
      return 'Sei arrivato a destinazione';
    case 'roundabout':
      return exit ? `Alla rotonda prendi la ${exit}ª uscita${on}` : `Entra nella rotonda${on}`;
    case 'on ramp':
      return `Prendi la rampa ${dir}${on}`.replace('  ', ' ');
    case 'off ramp':
      return `Prendi l'uscita ${dir}${on}`.replace('  ', ' ');
    case 'fork':
      return `Al bivio tieni ${dir || 'la corsia indicata'}${on}`;
    case 'merge':
      return `Immettiti ${dir}${on}`.replace('  ', ' ');
    case 'continue':
      return modifier === 'straight' || !modifier ? `Prosegui${on}` : `Prosegui ${dir}${on}`;
    case 'turn':
      return modifier === 'uturn' ? `Fai inversione a U${on}` : `Svolta ${dir}${on}`;
    default:
      return `Prosegui${on}`;
  }
}

/** Freccia per il banner svolta. */
export function maneuverArrow(type: ManeuverType, modifier?: string): string {
  if (type === 'arrive') return '🏁';
  if (type === 'roundabout') return '⟳';
  switch (modifier) {
    case 'left':
    case 'sharp left':
      return '⬅';
    case 'slight left':
      return '↖';
    case 'right':
    case 'sharp right':
      return '➡';
    case 'slight right':
      return '↗';
    case 'uturn':
      return '↩';
    default:
      return '⬆';
  }
}
