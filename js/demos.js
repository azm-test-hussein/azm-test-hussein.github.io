// Ausführungs-Animationen: je zwei Bilder (Start/Ende) aus der gemeinfreien
// Free Exercise DB (github.com/yuhonas/free-exercise-db, Unlicense), die sich abwechseln.
import { h, openSheet, closeSheet, toast } from './ui.js';
import { save } from './store.js';
import { byExactName, byId } from './exercise-db.js';
import { externalMediaFor } from './exercise-media.js';

const BASE = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/';
// Eigene AZM-Animationen (anim/male|female/NN_0.jpg = Start, NN_1.jpg = Ende), je nach Geschlecht
let genderFn = () => 'male';
export function setGenderFn(fn) { genderFn = fn; }
const isAzm = (id) => typeof id === 'string' && id.startsWith('azm:');
const IMG = (id, n) => isAzm(id) ? `anim/${genderFn() === 'female' ? 'female' : 'male'}/${id.slice(4)}_${n}.jpg` : `${BASE}exercises/${id}/${n}.jpg`;
/** Bildadresse (Start = 0, Ende = 1) einer Animation, z. B. für Vorschaubilder. @param {string} id @param {0|1} [n] */
export const demoSrc = (id, n = 0) => IMG(id, n);
const AZM_RULES = [
  [/butterfly reverse|reverse butterfly|hintere schulter|reverse fly/, '23'],
  [/butterfly|pec.?deck/, '01'],
  [/brustpresse.*(schräg|obere)|schrägbank.*(maschine|gerät)/, '03'],
  [/brustpresse|bankdrücken.*(maschine|gerät)/, '02'],
  [/kabelzug.*brust|cable cross|kabel.?cross|fliegende.*kabel|kabel.*fliegende|cable fly/, '04'],
  [/hammer/, '05'],
  [/preacher|scott/, '06'],
  [/kurzhantelrudern|einarmiges.*rudern/, '10'],
  [/rudern am gerät|maschinenrudern/, '07'],
  [/latzug|latziehen|lat.?pulldown/, '08'],
  [/rückenstrecker|hyperext/, '09'],
  [/trizepsdrücken.*(reverse|untergriff)/, '25'],
  [/trizepsdrücken.*seil/, '11'],
  [/einarmiges trizepsstrecken.*sitz/, '26'],
  [/einarmiges trizepsstrecken/, '12'],
  [/trizepsstrecken.*(sz|stange)/, '13'],
  [/waden/, '18'],
  [/beinpresse/, '14'],
  [/beinstrecker/, '15'],
  [/beinbeuger sitzend|sitzender beinbeuger/, '17'],
  [/beinbeuger/, '16'],
  [/crunch/, '19'],
  [/beinheben|leg.?raise/, '20'],
  [/schulterpresse|schulterdrücken/, '21'],
  [/seitheben/, '22'],
  [/shrug/, '24'],
  [/laufband/, '27'],
  [/crosstrainer|ellipt/, '28'],
  [/fahrrad|ergometer|bike/, '29'],
];
// Datenbank-Übungen, für die es eigene AZM-Bilder gibt (Nummern 30–95).
const DB2AZM = { 'Barbell_Bench_Press_-_Medium_Grip': '30', 'Incline_Dumbbell_Press': '31', 'Dumbbell_Bench_Press': '32', 'Dips_-_Chest_Version': '33', 'Pushups': '34', 'Barbell_Squat': '35', 'Front_Barbell_Squat': '36', 'Dumbbell_Lunges': '37', 'Romanian_Deadlift': '38', 'Barbell_Deadlift': '39', 'Barbell_Hip_Thrust': '40', 'Thigh_Abductor': '41', 'Thigh_Adductor': '42', 'Pullups': '43', 'Seated_Cable_Rows': '44', 'Bent_Over_Barbell_Row': '45', 'T-Bar_Row_with_Handle': '46', 'Face_Pull': '47', 'Straight-Arm_Pulldown': '48', 'Standing_Military_Press': '49', 'Arnold_Dumbbell_Press': '50', 'Front_Dumbbell_Raise': '51', 'Upright_Barbell_Row': '52', 'Barbell_Curl': '53', 'EZ-Bar_Curl': '54', 'Dumbbell_Bicep_Curl': '55', 'Concentration_Curls': '56', 'Standing_Biceps_Cable_Curl': '57', 'Incline_Dumbbell_Curl': '58', 'Triceps_Pushdown': '59', 'EZ-Bar_Skullcrusher': '60', 'Seated_Triceps_Press': '61', 'Tricep_Dumbbell_Kickback': '62', 'Close-Grip_Barbell_Bench_Press': '63', 'Dips_-_Triceps_Version': '64', 'Plank': '65', 'Side_Bridge': '66', 'Russian_Twist': '67', 'Mountain_Climbers': '68', 'Barbell_Ab_Rollout_-_On_Knees': '69', 'Rowing_Stationary': '70', 'Rope_Jumping': '71', 'Goblet_Squat': '72', 'Hack_Squat': '73', 'Dumbbell_Step_Ups': '74', 'One-Arm_Kettlebell_Swings': '75', 'Good_Morning': '76', 'Seated_Dumbbell_Palms-Up_Wrist_Curl': '77', 'Superman': '78', 'One-Legged_Cable_Kickback': '79', 'Plie_Dumbbell_Squat': '80', 'Pallof_Press': '81', 'Farmers_Walk': '82', 'Stairmaster': '83', 'Front_Box_Jump': '84', 'Air_Bike': '85', 'Barbell_Incline_Bench_Press_-_Medium_Grip': '86', 'Incline_Dumbbell_Flyes': '87', 'Dumbbell_Flyes': '88', 'Chin-Up': '89', 'Sumo_Deadlift': '90', 'Bent_Over_Two-Dumbbell_Row': '91', 'Smith_Machine_Squat': '92', 'Barbell_Lunge': '93', 'Reverse_Flyes': '94', 'Battling_Ropes': '95' };
const toAzm = (id) => (id && DB2AZM[id] ? `azm:${DB2AZM[id]}` : id);
const azmId = (name) => { const n = (name || '').toLowerCase(); const hit = AZM_RULES.find(([re]) => re.test(n)); return hit ? `azm:${hit[1]}` : null; };

// Zuordnung über den Übungsnamen (Reihenfolge zählt: spezielle Regeln zuerst).
const RULES = [
  [/butterfly reverse|hintere schulter|reverse fly/, 'Reverse_Machine_Flyes'],
  [/butterfly|pec.?deck/, 'Butterfly'],
  [/brustpresse.*(schräg|obere)/, 'Leverage_Incline_Chest_Press'],
  [/brustpresse|bankdrücken.*(maschine|gerät)/, 'Leverage_Chest_Press'],
  [/leg.?curl/, 'Lying_Leg_Curls'],
  [/kabelzug.*brust|cable cross|kabel.?cross/, 'Low_Cable_Crossover'],
  [/hammer/, 'Hammer_Curls'],
  [/preacher|scott/, 'Preacher_Curl'],
  [/kurzhantelrudern|einarmiges.*rudern/, 'One-Arm_Dumbbell_Row'],
  [/rudern am gerät|maschinenrudern/, 'Leverage_Iso_Row'],
  [/rudern.*kabel|kabelrudern/, 'Seated_Cable_Rows'],
  [/latzug|lat.?pulldown/, 'Wide-Grip_Lat_Pulldown'],
  [/rückenstrecker|hyperext/, 'Hyperextensions_Back_Extensions'],
  [/trizepsdrücken.*(reverse|untergriff)/, 'Reverse_Grip_Triceps_Pushdown'],
  [/trizepsdrücken.*seil/, 'Triceps_Pushdown_-_Rope_Attachment'],
  [/trizepsdrücken/, 'Triceps_Pushdown'],
  [/einarmiges trizepsstrecken/, 'Dumbbell_One-Arm_Triceps_Extension'],
  [/trizepsstrecken.*(sz|stange)/, 'Standing_Overhead_Barbell_Triceps_Extension'],
  [/trizepsstrecken/, 'Seated_Triceps_Press'],
  [/wadenheben.*(sitz)/, 'Seated_Calf_Raise'],
  [/waden/, 'Standing_Calf_Raises'],
  [/beinpresse/, 'Leg_Press'],
  [/beinstrecker/, 'Leg_Extensions'],
  [/beinbeuger sitzend/, 'Seated_Leg_Curl'],
  [/beinbeuger/, 'Lying_Leg_Curls'],
  // Weitere häufige Übungen (z. B. aus KI-Plänen) – Bilder aus der gemeinfreien Datenbank.
  [/curl.*schrägbank|schrägbank.?curl/, 'Incline_Dumbbell_Curl'],
  [/kabel.?curl|curl.*kabel/, 'Standing_Biceps_Cable_Curl'],
  [/unterarm|handgelenk|wrist/, 'Seated_Dumbbell_Palms-Up_Wrist_Curl'],
  [/^(?!.*trizeps)(.*(kickback|hüftstreck).*(kabel|gesäß|glute)|.*(kabel|gesäß).*kickback|.*glute.?kickback)/, 'One-Legged_Cable_Kickback'],
  [/sumo.?(kniebeuge|squat)/, 'Plie_Dumbbell_Squat'],
  [/ab.?wheel|rollout/, 'Barbell_Ab_Rollout_-_On_Knees'],
  [/superman/, 'Superman'],
  [/pallof/, 'Pallof_Press'],
  [/farmer|bauernlauf/, 'Farmers_Walk'],
  [/schrägbank.*kurzhantel|kurzhantel.*schrägbank|schrägbankdrücken.*kh/, 'Incline_Dumbbell_Press'],
  [/schrägbank/, 'Barbell_Incline_Bench_Press_-_Medium_Grip'],
  [/bankdrücken.*(eng)|enges bankdrücken/, 'Close-Grip_Barbell_Bench_Press'],
  [/kurzhantel.*(bankdrücken|drücken flach)|bankdrücken.*kurzhantel|kh.?bankdrücken/, 'Dumbbell_Bench_Press'],
  [/bankdrücken/, 'Barbell_Bench_Press_-_Medium_Grip'],
  [/fliegende.*schräg|schräg.*fliegende/, 'Incline_Dumbbell_Flyes'],
  [/fliegende|flys?\b|flyes/, 'Dumbbell_Flyes'],
  [/dips.*(trizeps|bank)|bankdips/, 'Dips_-_Triceps_Version'],
  [/dips/, 'Dips_-_Chest_Version'],
  [/liegestütz|push.?up/, 'Pushups'],
  [/klimmzug.*(unter|eng)|chin.?up/, 'Chin-Up'],
  [/klimmz|pull.?up/, 'Pullups'],
  [/rumänisch|romanian|gestreckt/, 'Romanian_Deadlift'],
  [/sumo/, 'Sumo_Deadlift'],
  [/kreuzheben|deadlift/, 'Barbell_Deadlift'],
  [/t.?bar/, 'T-Bar_Row_with_Handle'],
  [/vorgebeugt.*rudern.*kurz|kurzhantel.*rudern.*beid/, 'Bent_Over_Two-Dumbbell_Row'],
  [/langhantelrudern|vorgebeugtes rudern|rudern.*langhantel|langhantel.*rudern/, 'Bent_Over_Barbell_Row'],
  [/aufrechtes rudern|upright/, 'Upright_Barbell_Row'],
  [/face.?pull/, 'Face_Pull'],
  [/überzüge|pullover|straight.?arm|lat.?ziehen.*gestreckt/, 'Straight-Arm_Pulldown'],
  [/good.?morning/, 'Good_Morning'],
  [/konzentration/, 'Concentration_Curls'],
  [/schrägbank.*curl|curl.*schrägbank/, 'Incline_Dumbbell_Curl'],
  [/sz.*curl|curl.*sz|ez.*curl/, 'EZ-Bar_Curl'],
  [/langhantel.*curl|curl.*langhantel|langhantel.?curl/, 'Barbell_Curl'],
  [/bizeps|curl/, 'Dumbbell_Bicep_Curl'],
  [/french|stirn|skull/, 'EZ-Bar_Skullcrusher'],
  [/kickback|kick.?back/, 'Tricep_Dumbbell_Kickback'],
  [/frontkniebeuge|front.?squat/, 'Front_Barbell_Squat'],
  [/goblet/, 'Goblet_Squat'],
  [/hackenschmidt|hack.?squat/, 'Hack_Squat'],
  [/smith|multipresse/, 'Smith_Machine_Squat'],
  [/bulgar|split.?squat/, 'Dumbbell_Lunges'],
  [/ausfallschritt.*(lang|stange)/, 'Barbell_Lunge'],
  [/ausfallschritt|lunge/, 'Dumbbell_Lunges'],
  [/hip.?thrust|hüftheben|glute.?bridge|beckenheben/, 'Barbell_Hip_Thrust'],
  [/abduktor|abduktion|abductor/, 'Thigh_Abductor'],
  [/adduktor|adduktion|adductor/, 'Thigh_Adductor'],
  [/step.?up|aufsteiger/, 'Dumbbell_Step_Ups'],
  [/arnold/, 'Arnold_Dumbbell_Press'],
  [/military|überkopfdrücken|nackendrücken|frontdrücken/, 'Standing_Military_Press'],
  [/kurzhantel.*schulter|schulter.*kurzhantel/, 'Dumbbell_Shoulder_Press'],
  [/frontheben|front.?raise/, 'Front_Dumbbell_Raise'],
  [/reverse.*fliegende|vorgebeugtes seitheben|reverse.?flyes/, 'Reverse_Flyes'],
  [/nacken.*(heben|zieh)|kurzhantel.?shrug/, 'Dumbbell_Shrug'],
  [/seitstütz|side.?plank/, 'Side_Bridge'],
  [/unterarmstütz|plank|planke/, 'Plank'],
  [/russian|russisch/, 'Russian_Twist'],
  [/kabel.*crunch|crunch.*kabel/, 'Cable_Crunch'],
  [/ab.?roll|bauchroller/, 'Ab_Roller'],
  [/mountain|bergsteiger/, 'Mountain_Climbers'],
  [/rudergerät|rowing/, 'Rowing_Stationary'],
  [/stepper|treppen|stair/, 'Stairmaster'],
  [/seilspring|springseil|rope.?jump/, 'Rope_Jumping'],
  [/kettlebell/, 'One-Arm_Kettlebell_Swings'],
  [/battle.?rope|kampfseil/, 'Battling_Ropes'],
  [/box.?jump|kastensprung/, 'Front_Box_Jump'],
  [/kniebeuge|squat/, 'Barbell_Squat'],
  [/crunch/, 'Crunches'],
  [/beinheben.*häng/, 'Hanging_Leg_Raise'],
  [/beinheben/, 'Flat_Bench_Lying_Leg_Raise'],
  [/schulterpresse|schulterdrücken/, 'Leverage_Shoulder_Press'],
  [/seitheben/, 'Side_Lateral_Raise'],
  [/shrug/, 'Barbell_Shrug'],
  [/laufband/, 'Walking_Treadmill'],
  [/crosstrainer|ellipt/, 'Elliptical_Trainer'],
  [/fahrrad|ergometer|bike/, 'Recumbent_Bike'],
];

// Bild einer neuen Datenbank-Übung (js/exercise-media.js), roh – nie über DB2AZM auf eine Alt-Nummer umgeleitet.
export const dbMedia = (exo) => externalMediaFor(typeof exo.exerciseId === 'string' && byId(exo.exerciseId) ? exo.exerciseId : (byExactName(exo.name) || {}).exerciseId);

export function demoId(exo) {
  if (!exo) return null;
  // '' = keine Animation. Aus der Datenbank gewählte Übungen bekamen '' („kein fremdes Bild“); haben sie inzwischen ein
  // passendes Bild, wird es gezeigt – außer die Person hat es ausdrücklich abgeschaltet (demoOff).
  if (exo.demo === '' && !exo.demoOff && typeof exo.exerciseId === 'string') return dbMedia(exo);
  if (exo.demo !== undefined) return toAzm(exo.demo) || null;
  // P1: exakter Katalogname zuerst (Exercise Database 2.0). Behebt falsche Bilder per Namensregel (87→86, 89→43, 91→10,
  // 94→88). Übungen ohne eigenes Bild fallen auf die bisherigen Regeln zurück.
  const cat = byExactName(exo.name);
  if (cat && cat.media.mediaId) return cat.media.mediaId;
  const ext = dbMedia(exo);
  if (ext) return ext;
  if (/fahrrad.?crunch|bicycle crunch/i.test(exo.name)) return toAzm('Air_Bike');
  const own = azmId(exo.name);
  if (own) return own;
  const n = exo.name.toLowerCase();
  const hit = RULES.find(([re]) => re.test(n));
  return hit ? toAzm(hit[1]) : null;
}

// Beide Bilder liegen übereinander, eine globale Uhr blendet zwischen ihnen um.
setInterval(() => document.body.classList.toggle('demo-f1'), 900);

export function demoBox(id, opts = {}) {
  return h('div', { class: `demo ${opts.small ? 'small' : ''} ${isAzm(id) ? 'azm' : ''}`, onclick: opts.onclick },
    h('img', { src: IMG(id, 0), alt: 'Startposition', loading: 'lazy', onload: (ev) => { const im = ev.target; if (isAzm(id) && !opts.small && im.naturalWidth > im.naturalHeight) im.parentNode.style.aspectRatio = `${im.naturalWidth} / ${im.naturalHeight}`; } }),
    h('img', { src: IMG(id, 1), alt: 'Endposition', loading: 'lazy' }));
}

const credit = () => h('div', { class: 'muted small' }, 'Bilder: Free Exercise DB (gemeinfrei)');

// Für unbekannte Namen: passendste Übung aus der Datenbank suchen (deutsch → englisch übersetzt).
async function autoMatch(name) {
  const all = await loadDb();
  let q = name.toLowerCase().replace(/\(.*?\)/g, ' ').replace(/-/g, ' ');
  Object.entries(DE).forEach(([de, en]) => { q = q.replace(de, ` ${en} `); });
  const words = [...new Set(q.split(/[^a-z]+/).filter((w) => w.length > 2).map((w) => w.replace(/(es|s)$/, '')))].filter((w) => w.length > 2);
  if (!words.length) return null;
  let best = null; let score = 0;
  all.forEach((x) => {
    const t = `${x.name} ${x.eq} ${x.muscle}`.toLowerCase().replace(/-/g, ' ');
    const hits = words.filter((w) => t.includes(w)).length;
    const sc = hits - x.name.length / 400;
    if (hits && sc > score) { score = sc; best = x; }
  });
  return best && Math.ceil(score) >= Math.max(1, Math.ceil(words.length * 0.6)) ? best.id : null;
}

// Übungen ohne Namensregel (z. B. aus KI-Plänen) einmalig automatisch zuordnen.
let filling = false;
export async function fillDemos(list, onDone) {
  if (filling) return;
  const todo = list.filter((e) => e && e.name && e.demo === undefined && !demoId(e));
  if (!todo.length) return;
  filling = true;
  try {
    for (const e of todo) { const id = await autoMatch(e.name); if (id) e.demo = id; }
    save();
    onDone && onDone();
  } catch (err) { /* Datenbank nicht erreichbar – später erneut */ } finally { filling = false; }
}

export function showDemo(exo, rerender) {
  const id = demoId(exo);
  if (!id && exo.demo === undefined) {
    openSheet(exo.name, h('p', { class: 'muted' }, 'Suche passende Animation …'));
    autoMatch(exo.name).then((found) => {
      closeSheet();
      if (found) { exo.demo = found; save(); rerender && rerender(); }
      else exo.demo = undefined;
      showDemoNow(exo, rerender);
    }).catch(() => { closeSheet(); showDemoNow(exo, rerender); });
    return;
  }
  showDemoNow(exo, rerender);
}

function showDemoNow(exo, rerender) {
  const id = demoId(exo);
  openSheet(exo.name, h('div', { class: 'stack' },
    id ? demoBox(id) : h('p', { class: 'muted' }, 'Für diese Übung ist noch keine Animation hinterlegt.'),
    id && !isAzm(id) && credit(),
    exo.demo !== undefined && azmId(exo.name) ? h('button', { class: 'btn block', onclick: () => { delete exo.demo; delete exo.demoOff; save(); closeSheet(); rerender(); showDemo(exo, rerender); } }, 'AZM-Animation verwenden') : null,
    h('button', { class: 'btn block', onclick: () => { closeSheet(); pickDemo(exo, rerender); } }, id ? 'Andere Animation wählen' : 'Animation auswählen'),
    id && h('button', { class: 'btn ghost block', onclick: () => { exo.demo = ''; exo.demoOff = true; save(); closeSheet(); rerender(); } }, 'Keine Animation anzeigen')));
}

let db = null;
async function loadDb() {
  if (db) return db;
  const res = await fetch(`${BASE}dist/exercises.json`);
  if (!res.ok) throw new Error('load');
  db = (await res.json()).filter((x) => (x.images || []).length).map((x) => ({ id: x.id, name: x.name, eq: x.equipment || '', muscle: (x.primaryMuscles || [])[0] || '' }));
  return db;
}

// Deutsche Suchbegriffe auf Englisch übersetzen, damit die Suche in der (englischen) Datenbank klappt.
const DE = { schrägbank: 'incline', bankdrücken: 'bench press', schulterdrücken: 'shoulder press', klimmzüge: 'pull-up', kurzhanteln: 'dumbbell', liegend: 'lying', sitzend: 'seated', stehend: 'standing', einarmig: 'one-arm', hantel: 'dumbbell', brust: 'chest', rücken: 'back', schulter: 'shoulder', bizeps: 'curl', trizeps: 'triceps', bein: 'leg', waden: 'calf', bauch: 'ab', kabel: 'cable', kurzhantel: 'dumbbell', langhantel: 'barbell', maschine: 'machine', presse: 'press', rudern: 'row', heben: 'raise', strecken: 'extension', beugen: 'curl', kniebeuge: 'squat', kreuzheben: 'deadlift', ausfallschritt: 'lunge', liegestütz: 'push-up', klimmzug: 'pull-up', dips: 'dip', seitheben: 'lateral raise', fliegende: 'fly' };

export function pickDemo(exo, rerender) {
  openSheet('Animation wählen', (close) => {
    const list = h('div', { class: 'stack list' }, h('p', { class: 'muted' }, 'Lädt …'));
    const input = h('input', { class: 'text-input', type: 'search', placeholder: 'Suchen, z. B. „curl“ oder „Brust“' });
    const draw = () => {
      if (!db) return;
      let q = input.value.trim().toLowerCase();
      Object.entries(DE).forEach(([de, en]) => { q = q.replace(de, en); });
      const words = q.split(/\s+/).filter(Boolean);
      const hits = db.filter((x) => words.every((w) => `${x.name} ${x.eq} ${x.muscle}`.toLowerCase().includes(w))).slice(0, 40);
      list.replaceChildren(...(hits.length ? hits.map((x) => h('button', { class: 'list-row demo-pick', onclick: () => {
        exo.demo = x.id; delete exo.demoOff; save(); close(); rerender(); toast('Animation gespeichert');
      } }, h('img', { src: IMG(x.id, 0), loading: 'lazy', alt: '' }), h('div', { class: 'grow left' }, h('div', {}, x.name), h('div', { class: 'muted small' }, x.eq))))
        : [h('p', { class: 'muted' }, 'Nichts gefunden. Versuch einen anderen Begriff.')]));
    };
    input.addEventListener('input', draw);
    input.value = exo.name.split(/[ (/]/)[0];
    loadDb().then(draw).catch(() => list.replaceChildren(h('p', { class: 'muted' }, 'Die Bilddatenbank ist gerade nicht erreichbar. Bitte später nochmal versuchen.')));
    return h('div', { class: 'stack' }, input, list, credit());
  });
}

// Kleiner Knopf neben jeder Übung, öffnet die passende Animation.
export function demoButton(exo, rerender) {
  if (!exo) return null;
  return h('button', { class: `btn icon demo-btn ${demoId(exo) ? '' : 'none'}`, 'aria-label': 'Ausführung ansehen',
    onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); showDemo(exo, rerender); } }, '▶');
}
