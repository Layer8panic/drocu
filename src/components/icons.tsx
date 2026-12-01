import type { AlertCategory, ManeuverType } from '../types/navigation';
import {
  ArrowUp, ArrowUpLeft, ArrowUpRight, CornerUpLeft, CornerUpRight, Flag, Merge, RotateCcw, Undo2,
} from 'lucide-react';

/** Icone categoria disegnate a mano, stesso tratto di Lucide (24×24, stroke 2). Usate in React e nei marker mappa. */
const ALERT_PATHS: Record<AlertCategory, string> = {
  fixed_camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  mobile_camera: '<path d="M6 9h2l1.5-2.5h5L16 9h2v9H6z"/><circle cx="12" cy="13.5" r="2.6"/><path d="M2.5 10.5v5M21.5 10.5v5"/>',
  tutor_start: '<path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l4.5-5"/><circle cx="12" cy="17" r="1.3"/>',
  tutor_end: '<path d="M4 17a8 8 0 1 1 16 0"/><path d="M12 17l-3-5"/><path d="M8 21h8"/>',
  police_check: '<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z"/><path d="M9.5 12l2 2 3.5-4"/>',
  red_light_camera: '<rect x="8" y="2.5" width="8" height="19" rx="3"/><circle cx="12" cy="7" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="17" r="1.5"/>',
  ztl: '<circle cx="12" cy="12" r="9"/><path d="M7 12h10"/>',
  accident: '<path d="M5 18v-4l2-5h10l2 5v4"/><path d="M4 18h16v2.5H4z"/><path d="M12 2.5v3M8 3.8l1.2 2M16 3.8l-1.2 2"/>',
  hazard: '<path d="M12 3.5L21.5 20h-19z"/><path d="M12 10v4.5M12 17.5h.01"/>',
  roadwork: '<path d="M10 3h4l4.5 15h-13z"/><path d="M8.2 9h7.6M6.8 14h10.4"/><path d="M3 20.5h18"/>',
  congestion: '<rect x="3" y="5.5" width="8" height="5.5" rx="1.6"/><rect x="13" y="5.5" width="8" height="5.5" rx="1.6"/><rect x="8" y="13.5" width="8" height="5.5" rx="1.6"/>',
};

export function alertSvg(category: AlertCategory, size = 18, color = 'currentColor'): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ALERT_PATHS[category]}</svg>`;
}

export function AlertIcon({ category, size = 22, className }: { category: AlertCategory; size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      dangerouslySetInnerHTML={{ __html: ALERT_PATHS[category] }}
    />
  );
}

/** Colori categoria: saturi, leggibili su fondo scuro. */
export const ALERT_TONE: Record<AlertCategory, string> = {
  fixed_camera: '#FF453A',
  mobile_camera: '#FF453A',
  tutor_start: '#FF9F0A',
  tutor_end: '#FF9F0A',
  police_check: '#0A84FF',
  red_light_camera: '#FFD60A',
  ztl: '#BF5AF2',
  accident: '#FF375F',
  hazard: '#FF9F0A',
  roadwork: '#FF9F0A',
  congestion: '#FF453A',
};

export function ManeuverIcon({ type, modifier, size = 44 }: { type: ManeuverType; modifier?: string; size?: number }) {
  const p = { size, strokeWidth: 2.6, 'aria-hidden': true as const };
  if (type === 'arrive') return <Flag {...p} />;
  if (type === 'roundabout') return <RotateCcw {...p} />;
  if (type === 'merge') return <Merge {...p} />;
  switch (modifier) {
    case 'left':
    case 'sharp left':
      return <CornerUpLeft {...p} />;
    case 'right':
    case 'sharp right':
      return <CornerUpRight {...p} />;
    case 'slight left':
      return <ArrowUpLeft {...p} />;
    case 'slight right':
      return <ArrowUpRight {...p} />;
    case 'uturn':
      return <Undo2 {...p} />;
    default:
      return <ArrowUp {...p} />;
  }
}

export function LaneArrow({ indication, size = 18 }: { indication: string; size?: number }) {
  return <ManeuverIcon type="turn" modifier={indication === 'none' ? 'straight' : indication} size={size} />;
}
