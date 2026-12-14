// P6-Vorschau: SIMULIERTER Katalog. Ausdrücklich KEINE fachliche Prüfung und keine Freigabe echter Entwurfsübungen.
// Kopiert die Entwurfsdaten der Exercise-DB in neue IDs mit Präfix "sim." (provenance.simulated = true); die echten Einträge
// bleiben draft, validateDb() der Produktiv-DB weist sim.-IDs zurück. Wird nur bei aktivem Vorschau-Flag geladen.
import * as DB from '../exercise-db.js';

const P = 'sim.';
/** @param {{ exclude?: string[] }} [opts] echte IDs, die im Simulationskatalog fehlen sollen */
export function simulatedDb(opts = {}) {
  const exclude = new Set(opts.exclude || []);
  const recs = DB.exercises().filter((ex) => !exclude.has(ex.exerciseId)).map((ex) => {
    const c = structuredClone(ex);
    c.exerciseId = P + ex.exerciseId;
    c.familyId = P + ex.familyId;
    c.muscleMap.status = 'verified';
    c.provenance = { ...c.provenance, status: 'verified', simulated: true, origin: 'simulated_test_fixture', reviewerRole: 'simulated_no_review', reviewedAt: null, domainReview: { simulated: true } };
    c.relations.variantOf = c.relations.variantOf ? P + c.relations.variantOf : null;
    return Object.freeze(c);
  });
  const byIdMap = new Map(recs.map((r) => [r.exerciseId, r]));
  const edges = DB.edges().filter((e) => byIdMap.has(P + e.from) && byIdMap.has(P + e.to)).map((e) => ({ ...e, edgeId: P + e.edgeId, from: P + e.from, to: P + e.to, status: 'verified', simulated: true }));
  return {
    ...DB,
    SIMULATED: true,
    exercises: () => recs,
    byId: (/** @type {string} */ id) => byIdMap.get(id) || null,
    edges: () => edges,
    edgesFrom: (/** @type {string} */ id, /** @type {string} */ kind, /** @type {string} */ reason) => (reason && DB.FORBIDDEN_EDGE_REASONS.includes(reason)) ? [] : edges.filter((e) => e.from === id && (!kind || e.kind === kind) && (!reason || e.allowedReasons.includes(reason))),
  };
}
export const sim = (/** @type {string} */ id) => P + id;
