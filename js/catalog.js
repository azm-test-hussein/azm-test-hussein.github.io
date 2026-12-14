// AZM-Übungskatalog: alle 95 Übungen mit eigenen Bildern, nach Muskelgruppe und Bereich sortiert.
// [Nr, Name, Typ, Gewichtsschritt, Gruppe, Bereich]
import * as EXDB from './exercise-db.js';
export const GROUPS = [
  ['brust', 'Brust', '🫁', ['Obere Brust', 'Mittlere Brust', 'Untere Brust']],
  ['ruecken', 'Rücken', '🔙', ['Breite (Latissimus)', 'Dicke (Mitte)', 'Unterer Rücken']],
  ['schultern', 'Schultern', '🏔️', ['Vordere Schulter', 'Seitliche Schulter', 'Hintere Schulter', 'Nacken']],
  ['arme', 'Arme', '💪', ['Bizeps', 'Trizeps', 'Unterarme']],
  ['beine', 'Beine & Po', '🦵', ['Vorderer Oberschenkel', 'Hinterer Oberschenkel', 'Po (Gesäß)', 'Innenschenkel', 'Waden']],
  ['bauch', 'Bauch', '🔥', ['Gerader Bauch', 'Unterer Bauch', 'Seitlicher Bauch', 'Stabilität']],
  ['cardio', 'Cardio', '🏃', ['Ausdauer']],
];

// P1: Einzige Quelle ist js/exercise-db.js (Exercise Database 2.0). CATALOG und NEEDS sind unveränderte Projektionen
// der 95 Alt-Einträge (Test tests/exercise-db.test.mjs vergleicht mit dem eingefrorenen Altstand).
export const CATALOG = EXDB.legacyCatalog();

export const byNr = (nr) => CATALOG.find((c) => c.nr === nr);

// Was jede Übung an Ausstattung braucht (alle Einträge nötig). 'gym' = Gerät/Kabelzug, nur im Studio.
const NEEDS = EXDB.legacyNeeds();
export const HOME_EQUIP = [['db', 'Kurzhanteln'], ['bench', 'Hantelbank'], ['bb', 'Langhantel / SZ-Stange'], ['bar', 'Klimmzugstange'], ['dip', 'Dip-Barren'], ['kb', 'Kettlebell'],
  ['band', 'Widerstandsbänder'], ['rope', 'Springseil'], ['tread', 'Laufband'], ['cross', 'Crosstrainer'], ['bike', 'Heimtrainer / Ergometer'], ['rower', 'Rudergerät']];
/** Darf die Übung mit dieser Ausstattung gemacht werden? have = null → Fitnessstudio (alles). */
export const fits = (nr, have) => !have || (NEEDS[nr] || '').split(' ').filter(Boolean).every((t) => have.includes(t));
/** Katalog für den Trainingsvalidator (js/training-validator.js): Nummer, Name, Art, Gruppe, Bereich, Ausstattung. */
// P2 (C-121): gleiche Projektion wie der Server, mit exerciseId/familyId.
export const VALIDATOR_CATALOG = EXDB.validatorCatalog();
