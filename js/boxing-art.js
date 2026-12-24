// AZM Boxtraining – kleine eigene Piktogramme (Strichfiguren) zu „Schläge erklärt“. REIN: liefert SVG-Text, kein DOM.
// Farben kommen aus CSS: Körper = currentColor, hervorgehoben (.a) = --art-a (Standard var(--accent)), Hilfslinien (.g) blass.
// Seitenansicht mit Blick nach rechts (vorne = rechts); Ausweichen/Abrollen von vorn.

/** @typedef {[number, number]} Pt */
/** @param {Pt[]} p */
const line = (p, cls = '') => `<path${cls ? ` class="${cls}"` : ''} d="M${p.map(([x, y]) => `${x} ${y}`).join('L')}"/>`;
/** @param {number} x @param {number} y @param {number} r */
const dot = (x, y, r, cls = '') => `<circle${cls ? ` class="${cls}"` : ''} cx="${x}" cy="${y}" r="${r}"/>`;
/** Pfeil von a nach b (gerade) mit Spitze. @param {Pt} a @param {Pt} b */
function arrow(a, b, cls = 'a') {
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
  const tip = (d) => /** @type {Pt} */ ([Math.round(b[0] - 7 * Math.cos(ang + d)), Math.round(b[1] - 7 * Math.sin(ang + d))]);
  return line([a, b], `${cls} t`) + line([tip(0.5), b, tip(-0.5)], `${cls} t`);
}
/** Gebogener Pfeil (quadratische Kurve a–c–b) mit Spitze in Richtung c→b. @param {Pt} a @param {Pt} c @param {Pt} b */
function curve(a, c, b, cls = 'a') {
  const ang = Math.atan2(b[1] - c[1], b[0] - c[0]);
  const tip = (d) => /** @type {Pt} */ ([Math.round(b[0] - 7 * Math.cos(ang + d)), Math.round(b[1] - 7 * Math.sin(ang + d))]);
  return `<path class="${cls} t" d="M${a.join(' ')}Q${c.join(' ')} ${b.join(' ')}"/>` + line([tip(0.5), b, tip(-0.5)], `${cls} t`);
}

/**
 * Seitenansicht. lead/rear = [Schulter, Ellbogen, Faust]; hi = 'lead'|'rear' hebt den schlagenden Arm hervor.
 * dy senkt Oberkörper und Hüfte (Schlag zum Körper), die Füße bleiben am Boden.
 * @param {{lead?: Pt[], rear?: Pt[], hi?: string, dy?: number, back?: Pt[], front?: Pt[], extra?: string}} o
 */
function side(o) {
  const dy = o.dy || 0;
  const m = (/** @type {Pt[]} */ p) => p.map(([x, y]) => /** @type {Pt} */ ([x, y + dy]));
  const lead = m(o.lead || [[61, 35], [71, 48], [76, 30]]);
  const rear = m(o.rear || [[58, 35], [63, 51], [70, 27]]);
  const leg = (/** @type {Pt[]} */ l) => line([...m(l.slice(0, 2)), l[2]]);
  const arm = (/** @type {Pt[]} */ x, hi) => line(x, hi ? 'a' : '') + dot(x[2][0], x[2][1], 4.5, hi ? 'a f' : 'f');
  return line([[16, 108], [104, 108]], 'g') + dot(60, 18 + dy, 8) + line(m([[59, 27], [55, 65]]))
    + leg(o.back || [[55, 65], [45, 86], [36, 106]]) + leg(o.front || [[55, 65], [67, 85], [76, 106]])
    + arm(rear, o.hi === 'rear') + arm(lead, o.hi === 'lead') + (o.extra || '');
}

/**
 * Vorderansicht, Oberkörper um lean Grad um die Hüfte gekippt. Fäuste neben dem Kinn.
 * @param {{lean?: number, hip?: Pt, legs?: Pt[][], extra?: string}} o
 */
function front(o) {
  const hip = o.hip || [60, 66];
  const r = ((o.lean || 0) * Math.PI) / 180;
  const q = (/** @type {Pt} */ [x, y]) => {
    const dx = x - 60; const dz = y - 66;
    return /** @type {Pt} */ ([Math.round(hip[0] + dx * Math.cos(r) - dz * Math.sin(r)), Math.round(hip[1] + dx * Math.sin(r) + dz * Math.cos(r))]);
  };
  const arm = (/** @type {Pt[]} */ x) => line(x.map(q)) + dot(...q(x[2]), 4.5, 'f');
  const legs = o.legs || [[[53, 66], [46, 86], [42, 106]], [[67, 66], [74, 86], [78, 106]]];
  return line([[16, 108], [104, 108]], 'g') + dot(...q([60, 18]), 8) + line([q([60, 27]), q([60, 66])]) + line([q([47, 35]), q([73, 35])])
    + line([[hip[0] - 8, hip[1]], [hip[0] + 8, hip[1]]]) + legs.map((l) => line(l)).join('')
    + arm([[47, 35], [43, 49], [51, 29]]) + arm([[73, 35], [77, 49], [69, 29]]) + (o.extra || '');
}

const BODY = {
  // Grundstellung: Schrittstellung, Fäuste am Kinn, Abstand der Füße markiert.
  stance: side({ extra: line([[36, 115], [76, 115]], 'a t') + line([[36, 112], [36, 118]], 'a t') + line([[76, 112], [76, 118]], 'a t') }),
  // Faust: Daumen außen über den Fingern, Handgelenk gerade (gestrichelte Linie durch Unterarm und Knöchel).
  fist: '<rect x="44" y="40" width="44" height="40" rx="12"/>' + line([[56, 40], [56, 60]]) + line([[67, 40], [67, 60]]) + line([[78, 40], [78, 60]])
    + '<path d="M48 64Q60 58 82 66"/>' + line([[12, 50], [44, 50]]) + line([[12, 72], [44, 72]]) + line([[88, 46], [88, 62]], 'a')
    + line([[6, 61], [110, 61]], 'g d'),
  jab: side({ lead: [[61, 35], [80, 34], [99, 33]], hi: 'lead', extra: arrow([78, 20], [106, 20]) }),
  cross: side({ rear: [[60, 35], [80, 35], [100, 34]], lead: [[62, 35], [71, 48], [75, 29]], hi: 'rear',
    back: [[55, 65], [47, 86], [40, 104]], extra: arrow([78, 20], [106, 20]) + curve([28, 98], [30, 90], [38, 92]) }),
  hook: side({ lead: [[61, 35], [79, 33], [90, 43]], hi: 'lead', extra: curve([72, 18], [102, 14], [100, 38]) }),
  upper: side({ rear: [[58, 37], [70, 58], [82, 40]], hi: 'rear', front: [[55, 65], [69, 84], [76, 106]], back: [[55, 65], [43, 84], [36, 106]],
    extra: curve([91, 72], [97, 54], [91, 34]) }),
  body: side({ dy: 12, lead: [[61, 35], [80, 41], [98, 45]], hi: 'lead', front: [[55, 65], [73, 82], [78, 106]], back: [[55, 65], [41, 84], [34, 106]],
    extra: arrow([78, 40], [106, 40]) }),
  // Ausweichen (von vorn): Oberkörper kippt leicht, der Kopf verlässt die Linie (gestrichelt = vorher).
  slip: front({ lean: -11, extra: dot(60, 18, 8, 'g d') + arrow([58, 6], [36, 6]) }),
  // Abrollen (von vorn): in die Knie, der Kopf wandert im U unter dem Haken durch.
  roll: front({ hip: [60, 86], legs: [[[53, 86], [38, 95], [40, 106]], [[67, 86], [82, 95], [80, 106]]],
    extra: dot(30, 18, 8, 'g d') + dot(90, 18, 8, 'g d') + curve([38, 22], [60, 56], [82, 22]) }),
  step: side({ back: [[55, 65], [39, 86], [26, 106]], extra: line([[55, 65], [45, 86], [36, 106]], 'g d') + arrow([44, 116], [20, 116]) }),
};

/** Alle vorhandenen Bilder (Schlüssel = TECH.k aus boxing-core.js). */
export const ART_KEYS = Object.freeze(Object.keys(BODY));

/** SVG-Text für eine Erklärung oder null (schmückend, aria-hidden: der Text daneben erklärt). @param {string} k */
export function artSvg(k) {
  if (!Object.prototype.hasOwnProperty.call(BODY, k)) return null;
  return '<svg class="box-art-svg" viewBox="0 0 120 120" width="120" height="120" aria-hidden="true" focusable="false">'
    + `<g fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">${BODY[/** @type {keyof typeof BODY} */ (k)]}</g></svg>`;
}
