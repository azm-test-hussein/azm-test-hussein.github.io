// Vorlage „5er-Split (Vorlage)“ und Supplement-Vorlage (für alle Nutzer, neutral benannt).
const S = [12, 10, 8, 6];
const ABS = ['15-20', '15-20', '15-20', '15-20'];

// [schlüssel, name, typ, gewichtsschritt]
const EX = [
  ['butterfly', 'Butterfly / Pec-Deck', 'weight', 2.5],
  ['bp_flat', 'Brustpresse gerade', 'weight', 2.5],
  ['bp_incl', 'Brustpresse schräg (obere Brust)', 'weight', 2.5],
  ['cable_up', 'Kabelzug obere Brust (unten → oben)', 'weight', 2.5],
  ['hammer', 'Hammer Curls', 'weight', 1],
  ['preacher', 'Preacher Curls (Scott-Curls)', 'weight', 2.5],
  ['row_m', 'Rudern am Gerät, breiter Griff', 'weight', 2.5],
  ['lat', 'Latzug, breiter Griff', 'weight', 2.5],
  ['backext', 'Rückenstrecker', 'weight', 2.5],
  ['row_db', 'Einarmiges Kurzhantelrudern', 'weight', 1],
  ['tri_rope', 'Trizepsdrücken Kabel mit Seil', 'weight', 2.5],
  ['tri_oh_db', 'Einarmiges Trizepsstrecken über Kopf (KH)', 'weight', 1],
  ['tri_oh_sz', 'Trizepsstrecken über Kopf (SZ-Stange)', 'weight', 2.5],
  ['legpress', 'Beinpresse', 'weight', 2.5],
  ['legext', 'Beinstrecker', 'weight', 2.5],
  ['legcurl_ly', 'Beinbeuger liegend', 'weight', 2.5],
  ['legcurl_sit', 'Beinbeuger sitzend', 'weight', 2.5],
  ['calf', 'Wadenheben Maschine', 'weight', 2.5],
  ['crunch', 'Crunches', 'reps', 2.5],
  ['legraise', 'Beinheben', 'reps', 2.5],
  ['shpress', 'Schulterpresse', 'weight', 2.5],
  ['latraise', 'Seitheben an der Maschine', 'weight', 2.5],
  ['revfly', 'Butterfly Reverse (hintere Schulter)', 'weight', 2.5],
  ['shrug', 'Shrugs Multipresse', 'weight', 2.5],
  ['tri_sz_rev', 'Trizepsdrücken Kabel SZ, Reverse-Griff', 'weight', 2.5],
  ['tri_oh_db_sit', 'Einarmiges Trizepsstrecken über Kopf sitzend (KH)', 'weight', 1],
  ['cardio', 'Cardio', 'cardio', 2.5],
];

const DAYS = [
  ['Brust & Bizeps', ['butterfly', 'bp_flat', 'bp_incl', 'cable_up', 'hammer', 'preacher']],
  ['Rücken & Trizeps', ['row_m', 'lat', 'backext', 'row_db', 'tri_rope', 'tri_oh_db', 'tri_oh_sz']],
  ['Beine & Bauch', ['legpress', 'legext', 'legcurl_ly', 'legcurl_sit', 'calf', 'crunch', 'legraise']],
  ['Ruhetag', null],
  ['Schultern & Nacken + Bauch', ['shpress', 'latraise', 'revfly', 'shrug', 'crunch', 'legraise']],
  ['Arme, Bauch & Cardio', ['preacher', 'hammer', 'tri_sz_rev', 'tri_rope', 'tri_oh_db_sit?', 'crunch', 'legraise', 'cardio']],
  ['Ruhetag', null],
];

export function buildTemplate(uid) {
  const ids = {};
  const exercises = {};
  for (const [key, name, type, step] of EX) {
    const id = uid();
    ids[key] = id;
    exercises[id] = { id, name, type, step, rest: 90, note: '' };
  }
  const days = DAYS.map(([name, list]) => ({
    id: uid(),
    name,
    rest: !list,
    items: (list || []).map((k) => {
      const optional = k.endsWith('?');
      const ex = exercises[ids[k.replace('?', '')]];
      return {
        exId: ex.id,
        optional,
        targets: ex.type === 'reps' ? [...ABS] : ex.type === 'cardio' ? ['20-30 Min'] : [...S],
      };
    }),
  }));
  return { exercises, days };
}

// zeit: morning | meal | evening | pre | intra | post   tage: daily | training | rest | alt
export function buildSuppTemplate(uid, startDate) {
  return [
    ['ESN Multivitamin', '2 Kapseln', 'morning', 'daily'],
    ['ESN Multivitamin', '2 Kapseln', 'evening', 'daily'],
    ['ESN Omega-3', '2 Kapseln', 'morning', 'daily'],
    ['ESN Omega-3', '2 Kapseln', 'evening', 'daily'],
    ['Vitamin D3 + K2', '2 Kapseln', 'morning', 'alt'],
    ['Zink Daily', '25 mg, einzeln', 'meal', 'daily'],
    ['Magnesium', 'laut Etikett', 'evening', 'daily'],
    ['Kreatin-Monohydrat', '5 g', 'pre', 'training'],
    ['ESN EAAs', '1 Scoop', 'intra', 'training'],
    ['Kreatin-Monohydrat', '5 g', 'post', 'training'],
    ['Proteinshake', '20–30 g Protein', 'post', 'training'],
    ['Proteinshake', '20–30 g Protein', 'morning', 'rest'],
    ['Kreatin-Monohydrat', '10 g', 'morning', 'rest'],
  ].map(([name, amount, time, days]) => ({ id: uid(), name, amount, time, days, start: startDate }));
}
