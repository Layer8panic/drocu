/** Ogni pulsante risponde al dito: si schiaccia appena e manda un lampo. Vale per tutti, senza toccare i componenti. */
export function pressFx() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  addEventListener('click', (e) => {
    const b = (e.target as Element | null)?.closest?.('button');
    if (!b || b.disabled || b.closest('.maplibregl-marker')) return;
    b.animate([{ transform: 'scale(.94)', filter: 'brightness(1.9)' }, { transform: 'scale(1.02)', filter: 'brightness(1.25)', offset: 0.55 }, { transform: 'none', filter: 'none' }], { duration: 260, easing: 'ease-out' });
  }, { capture: true, passive: true });
}
