/** L'autista di bordo: stesse indicazioni, ma dà del lei. Le frasi urgenti restano corte. */
const VERBS: Record<string, string> = {
  svolta: 'svolti', prendi: 'prenda', prosegui: 'prosegua', tieni: 'tenga', resta: 'resti', vai: 'vada', esci: 'esca', immettiti: 'si immetta', imbarcati: 'si imbarchi',
  continua: 'continui', fai: 'faccia', scendi: 'scenda', rallenta: 'rallenti', parti: 'parta', guidi: 'guida', entri: 'entriamo', arrivi: 'arriviamo', sei: 'siamo', stai: 'stiamo', arrivato: 'arrivati',
};
// solo a inizio frase o dopo una distanza: i nomi delle strade non si toccano
const RE = new RegExp(`(^|[.,:] |metri |chilometr[oi] |poi |rotonda |siamo )(${Object.keys(VERBS).join('|')})(?=$|[\\s,.:])`, 'gi');
const swap = (t: string) => t.replace(RE, (_, pre: string, v: string) => {
  const n = VERBS[v.toLowerCase()];
  return pre + (v[0] === v[0].toUpperCase() ? n[0].toUpperCase() + n.slice(1) : n);
});

export function polite(text: string, hour = new Date().getHours()): string {
  if (text === 'Sei arrivato') return 'Siamo arrivati a destinazione. È stato un piacere accompagnarla.';
  if (text === 'Ricalcolo') return 'Nessun problema, ricalcolo il percorso.';
  if (text.startsWith('Partiamo')) return `${hour >= 5 && hour < 17 ? 'Buongiorno' : 'Buonasera'}, sono al suo servizio. ${text}.`;
  return swap(swap(text)); // due passate: "sei arrivato" cambia in due tempi
}
