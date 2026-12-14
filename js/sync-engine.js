// AZM 2.0 P0.2 – Synchronisierung des Nutzerdokuments mit Revision (Compare-and-Swap) statt Last-write-wins.
// Rein und injizierbar (keine Imports): rpc, Zustand, Merge, Übernahme, Kontextprüfung und Metadaten kommen von außen.
//
// Vertrag (Server: sync_get / sync_put, Spezifikation AZM_P0_2_DATA_INTEGRITY_SPEC.md §3):
//  * Jeder Schreibversuch nennt die zuletzt gesehene Revision und Löschepoche. Ist der Server weiter (CONFLICT), wird der
//    Serverstand mit dem lokalen Stand zusammengeführt (merge, nichts Erfasstes geht verloren) und erneut versucht.
//  * EPOCH_MISMATCH: auf einem anderen Gerät wurden die Serverdaten gelöscht. Es wird NICHTS hochgeladen (keine
//    Wiederbelebung gelöschter Daten); die Entscheidung liegt beim Nutzer (acceptDeletion / keepLocalAsNew).
//  * Kontowechsel während einer Anfrage: Ergebnis wird verworfen (keine Übernahme fremder Daten, keine Metadaten des
//    neuen Kontos verändert).
//  * Es läuft immer höchstens ein Vorgang je Engine; weitere Aufträge werden zu einem Folgelauf zusammengefasst.

export const SYNC_CODES = Object.freeze(['OK', 'CONFLICT_RETRY_EXHAUSTED', 'DELETED_ELSEWHERE', 'CONTEXT_CHANGED', 'DATA_TOO_LARGE', 'DATA_INVALID', 'RPC_ERROR', 'OFFLINE']);

/** @param {unknown} v */
const isMeta = (v) => !!v && typeof v === 'object' && Number.isSafeInteger(/** @type {any} */ (v).revision) && /** @type {any} */ (v).revision >= 0
  && Number.isSafeInteger(/** @type {any} */ (v).epoch) && /** @type {any} */ (v).epoch >= 0;

/**
 * @param {{
 *  rpc: (name: string, args?: object) => Promise<{data: any, error: any}>,
 *  getState: () => any, merge: (local: any, remote: any) => any, adopt: (next: any) => void,
 *  context: () => unknown, isCurrent: (ctx: unknown) => boolean,
 *  loadMeta: (ctx: unknown) => any, saveMeta: (ctx: unknown, meta: {revision: number, epoch: number}) => void,
 *  device?: string, maxRetries?: number, online?: () => boolean }} deps
 */
export function createSyncEngine(deps) {
  const maxRetries = deps.maxRetries ?? 3;
  /** @type {Promise<any>|null} */
  let running = null;
  let again = false, againPull = false;

  /** @param {string} name @param {object} [args] */
  async function call(name, args) {
    const { data, error } = await deps.rpc(name, args);
    if (error || !data || typeof data !== 'object') throw Object.assign(new Error('RPC_ERROR'), { cause: error });
    return data;
  }

  /** Ein vollständiger Lauf: lesen (falls nötig), zusammenführen, schreiben. @param {boolean} forcePull */
  async function run(forcePull) {
    if (deps.online && !deps.online()) return { ok: false, code: 'OFFLINE' };
    const ctx = deps.context();
    let meta = isMeta(deps.loadMeta(ctx)) ? { ...deps.loadMeta(ctx) } : null;
    try {
      if (forcePull || !meta) {
        const remote = await call('sync_get');
        if (!deps.isCurrent(ctx)) return { ok: false, code: 'CONTEXT_CHANGED' };
        const rEpoch = Number.isSafeInteger(remote.epoch) ? remote.epoch : 0;
        if (meta && rEpoch !== meta.epoch) return { ok: false, code: 'DELETED_ELSEWHERE', epoch: rEpoch };
        if (remote.exists === true) {
          const merged = deps.merge(deps.getState(), remote.data);
          if (JSON.stringify(merged) !== JSON.stringify(deps.getState())) deps.adopt(merged);
        }
        meta = { revision: remote.exists === true && Number.isSafeInteger(remote.revision) ? remote.revision : 0, epoch: rEpoch };
        deps.saveMeta(ctx, meta);
        // Nichts hochladen, wenn der Server schon genau diesen Stand hat.
        if (remote.exists === true && JSON.stringify(remote.data) === JSON.stringify(deps.getState())) return { ok: true, code: 'OK', revision: meta.revision, uploaded: false };
      }
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        if (!deps.isCurrent(ctx)) return { ok: false, code: 'CONTEXT_CHANGED' };
        const payload = JSON.stringify(deps.getState());
        const res = await call('sync_put', { p_base_revision: meta.revision, p_epoch: meta.epoch, p_data: JSON.parse(payload), p_device: deps.device ?? null });
        if (!deps.isCurrent(ctx)) return { ok: false, code: 'CONTEXT_CHANGED' };
        if (res.ok === true) {
          meta = { revision: res.revision, epoch: meta.epoch };
          deps.saveMeta(ctx, meta);
          // Während der Anfrage geändert → Folgelauf nötig (der Server hat den älteren Stand).
          return { ok: true, code: 'OK', revision: res.revision, uploaded: true, stale: JSON.stringify(deps.getState()) !== payload };
        }
        if (res.code === 'CONFLICT') {
          if (res.data !== null && res.data !== undefined) {
            const merged = deps.merge(deps.getState(), res.data);
            if (JSON.stringify(merged) !== JSON.stringify(deps.getState())) deps.adopt(merged);
          }
          meta = { revision: Number.isSafeInteger(res.revision) ? res.revision : 0, epoch: Number.isSafeInteger(res.epoch) ? res.epoch : meta.epoch };
          deps.saveMeta(ctx, meta);
          continue;
        }
        if (res.code === 'EPOCH_MISMATCH') return { ok: false, code: 'DELETED_ELSEWHERE', epoch: res.epoch };
        if (res.code === 'DATA_TOO_LARGE' || res.code === 'DATA_INVALID') return { ok: false, code: res.code };
        return { ok: false, code: 'RPC_ERROR' };
      }
      return { ok: false, code: 'CONFLICT_RETRY_EXHAUSTED' };
    } catch {
      return { ok: false, code: 'RPC_ERROR' };
    }
  }

  /** Synchronisieren (seriell). @param {{pull?: boolean}} [o] */
  function sync(o = {}) {
    if (running) { again = true; againPull = againPull || !!o.pull; return running; }
    running = (async () => {
      let r;
      let pull = !!o.pull, rounds = 0;
      do { again = false; r = await run(pull); pull = againPull; againPull = false; } while ((again || r.stale) && r.ok && ++rounds < 5);
      return r;
    })().finally(() => { running = null; });
    return running;
  }

  /**
   * Nach DELETED_ELSEWHERE: Löschung übernehmen (lokale Trainingsdaten über reset entfernen; Warnungen bleiben dort
   * erhalten) und mit der neuen Epoche weiterarbeiten. @param {() => {ok: boolean}} reset @param {number} epoch
   */
  function acceptDeletion(reset, epoch) {
    const ctx = deps.context();
    const r = reset();
    if (!r || r.ok !== true) return { ok: false, code: 'RESET_FAILED' };
    deps.saveMeta(ctx, { revision: 0, epoch });
    return { ok: true };
  }
  /** Nach DELETED_ELSEWHERE: den lokalen Stand bewusst als Neuanfang in der neuen Epoche hochladen. @param {number} epoch */
  function keepLocalAsNew(epoch) {
    deps.saveMeta(deps.context(), { revision: 0, epoch });
    return sync();
  }
  return { sync, acceptDeletion, keepLocalAsNew };
}
