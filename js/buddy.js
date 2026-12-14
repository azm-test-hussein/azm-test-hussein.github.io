// Buddys: gegenseitig Trainingstage und Fortschritt sehen, sich per Knopf motivieren (mit Push).
// Geteilt wird nur eine Trainings-Zusammenfassung (Tabelle buddy_shares), nie Körpergewicht, Fotos oder Essen.
import * as C from './cloud.js';
import * as S from './store.js';
import { state, dayKey, ex, workingSets } from './store.js';
import { h, toast, confirmSheet, openSheet, fmtKg } from './ui.js';

let rerender = () => {};
export const setRerender = (fn) => (rerender = fn);

export const KINDS = {
  go: '💪 Geh ins Training!',
  great: '🔥 Geil, du hast schon trainiert!',
  together: '🤝 Lass heute zusammen trainieren!',
  strong: '🏆 Starke Serie, weiter so!',
};

let buddies = null; // [{id, name, data, updated_at}]
let messages = [];
let setupMissing = false;
let loading = false;
let pushOn = null;
export const pushIsOn = () => pushOn === 'on';

const on = () => C.enabled && !!C.user;

// ---------- eigene Daten teilen ----------
function snapshot() {
  const w = S.week();
  const sessions = state.sessions.slice(-40).map((s) => ({
    d: dayKey(s.start),
    name: s.dayName,
    ex: (s.entries || []).filter((e) => !e.skipped && (workingSets(e).length || (e.cardio && e.cardio.done))).map((e) => ({
      n: (ex(e.exId) || {}).name || '?',
      s: workingSets(e).map((x) => [x.w == null ? null : x.w, x.r]),
      c: e.cardio && e.cardio.done ? `${e.cardio.min} Min. ${e.cardio.device || ''}`.trim() : undefined,
    })),
  }));
  const bests = Object.values(state.exercises).filter((e) => e.type === 'weight').map((e) => ({ e, b: S.bests(e.id).maxW }))
    .filter((x) => x.b && x.b.w).sort((a, b) => b.b.date - a.b.date).slice(0, 30).map((x) => ({ n: x.e.name, w: x.b.w, r: x.b.r, d: dayKey(x.b.date) }));
  const monday = new Date(); monday.setDate(monday.getDate() - S.weekdayIndex());
  const thisWeek = w.map((_, i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); const p = S.planFor(d); return p ? p.name : null; });
  return { v: 1, streak: S.streak(), week: thisWeek, sessions, bests, goal: weekGoal() };
}

// ---------- Wochen-Challenge ----------
const mondayKey = () => { const m = new Date(); m.setDate(m.getDate() - S.weekdayIndex()); return dayKey(m); };
export function weekGoal() {
  if (state.settings.weekGoal) return state.settings.weekGoal;
  return Math.max(1, S.week().filter(Boolean).length);
}
const daysDone = (dates) => { const mk = mondayKey(); return new Set(dates.filter((d) => d >= mk)).size; };
function challengeRows() {
  const me = { name: 'Du', done: daysDone(state.sessions.map((x) => dayKey(x.start))), goal: weekGoal(), me: true };
  const others = (buddies || []).map((b) => ({ name: b.name || 'Buddy', done: daysDone(((b.data || {}).sessions || []).map((x) => x.d)), goal: (b.data && b.data.goal) || 4 }));
  return [me, ...others].sort((a, b) => b.done / b.goal - a.done / a.goal);
}
function challengeBlock() {
  const rows = challengeRows();
  const left = 6 - S.weekdayIndex();
  return h('div', { class: 'stack challenge' },
    h('div', { class: 'row between' }, h('div', { class: 'small strong' }, '🏁 Wochen-Challenge'),
      h('button', { class: 'plain small muted', onclick: setGoal }, `Dein Ziel: ${weekGoal()} ✎`)),
    rows.map((r) => h('div', { class: 'mg-row' },
      h('span', { class: `mg-l ${r.me ? 'strong' : ''}` }, `${r.done >= r.goal ? '🏆 ' : ''}${r.name}`),
      h('div', { class: 'mg-bar' }, h('div', { class: `mg-fill ${r.done >= r.goal ? 'good' : 'high'}`, style: `width:${Math.min(100, (r.done / r.goal) * 100)}%` })),
      h('span', { class: 'mg-v' }, `${r.done}/${r.goal}`))),
    h('div', { class: 'small muted' }, left ? `Noch ${left} ${left === 1 ? 'Tag' : 'Tage'} diese Woche.` : 'Letzter Tag der Woche!'));
}
function setGoal() {
  openSheet('Wochenziel', (close) => h('div', { class: 'stack' },
    h('p', { class: 'small muted' }, 'Wie viele Trainingstage willst du diese Woche schaffen? Deine Buddys sehen dein Ziel.'),
    h('div', { class: 'chips' }, [1, 2, 3, 4, 5, 6, 7].map((n) => h('button', { class: `chip ${weekGoal() === n ? 'sel' : ''}`, onclick: () => { state.settings.weekGoal = n; save(); close(); rerender(); } }, String(n)))),
    h('button', { class: 'btn ghost block', onclick: () => { delete state.settings.weekGoal; save(); close(); rerender(); } }, 'Automatisch nach Plan')));
}

let shareTimer = null;
let lastShared = '';
async function share() {
  if (!on() || !navigator.onLine) return;
  const data = snapshot();
  const str = JSON.stringify(data);
  if (str === lastShared) return;
  const { error } = await C.client.from('buddy_shares').upsert({ user_id: C.user.id, data, updated_at: new Date().toISOString() });
  if (!error) lastShared = str;
}
S.onSave(() => { clearTimeout(shareTimer); shareTimer = setTimeout(share, 4000); });

// ---------- laden ----------
export async function load(force = false) {
  if (!on() || loading || (buddies && !force)) return;
  loading = true;
  try {
    const [b, m] = await Promise.all([C.client.rpc('my_buddies'), C.client.rpc('my_buddy_messages')]);
    if (b.error) throw b.error;
    buddies = b.data || [];
    messages = (m.data || []);
    setupMissing = false;
  } catch (e) {
    if (/my_buddies|function|schema/i.test(e.message || '')) setupMissing = true;
    buddies = buddies || [];
  } finally {
    loading = false;
    pushOn = await pushState();
    rerender();
  }
  share();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && on()) load(true); });

export function reset() { buddies = null; messages = []; lastShared = ''; }

// ---------- Buddy-Link ----------
const code = new URLSearchParams(location.search).get('buddy');
if (code) sessionStorage.setItem('buddyCode', code);

export async function handleLink() {
  const c = sessionStorage.getItem('buddyCode');
  if (location.search.includes('buddy=')) window.history.replaceState(null, '', location.pathname + location.hash);
  if (!c || !on()) return;
  sessionStorage.removeItem('buddyCode');
  const { data, error } = await C.client.rpc('accept_buddy', { buddy_code: c });
  if (error) {
    toast(/own code/.test(error.message) ? 'Das ist dein eigener Buddy-Link 😄' : /invalid/.test(error.message) ? 'Dieser Buddy-Link ist ungültig.' : 'Buddy-Link konnte nicht eingelöst werden.');
    return;
  }
  toast(`Du bist jetzt mit ${data} verbunden 🤝`);
  load(true);
}

// Release 2.0: Doppeltipp erzeugt keinen zweiten Teilen-Dialog bzw. keine zweite Nachricht (eine Aktion zur Zeit).
let inviting = false;
async function invite() {
  if (inviting) return;
  inviting = true;
  try {
    const { data, error } = await C.client.rpc('my_buddy_code', { renew: false });
    if (error) throw error;
    const url = `${C.siteUrl()}?buddy=${data}`;
    const text = 'Lass uns mit AZM zusammen trainieren! Tipp auf den Link, dann sind wir Buddys:';
    if (navigator.share) { try { await navigator.share({ title: 'AZM Buddy', text, url }); return; } catch (e) { if (e.name === 'AbortError') return; } }
    await navigator.clipboard.writeText(`${text} ${url}`);
    toast('Link kopiert, schick ihn deinem Kumpel');
  } catch (e) {
    toast('Buddy-Link konnte nicht erstellt werden.');
  } finally { inviting = false; }
}

// ---------- motivieren ----------
let sending = false;
async function send(b, kind) {
  if (sending) return;
  sending = true;
  try {
    const { data, error } = await C.client.functions.invoke('push', { body: { action: 'buddy', to: b.id, kind } });
    if (error) {
      let msg = 'Konnte nicht gesendet werden.';
      try { const j = await error.context.json(); if (j.error) msg = j.error; } catch (e) { /* ignorieren */ }
      return toast(msg);
    }
    toast(data && data.pushed ? `An ${b.name} gesendet` : `Gesendet. ${b.name} sieht es beim nächsten Öffnen.`);
  } catch (e) {
    toast('Konnte nicht gesendet werden.');
  } finally { sending = false; }
}

async function dismiss(m) {
  messages = messages.filter((x) => x.id !== m.id);
  rerender();
  await C.client.from('buddy_messages').update({ read_at: new Date().toISOString() }).eq('id', m.id);
}

// ---------- Push ----------
function urlB64(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

async function pushState() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  try {
    const reg = await navigator.serviceWorker.ready;
    return (await reg.pushManager.getSubscription()) ? 'on' : 'off';
  } catch (e) { return 'off'; }
}

export async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return openSheet('Benachrichtigungen', h('p', {}, 'Auf dem iPhone gehen Benachrichtigungen nur, wenn AZM auf dem Home-Bildschirm installiert ist: In Safari auf Teilen (Quadrat mit Pfeil) → „Zum Home-Bildschirm“. Dann die App von dort öffnen und hier nochmal tippen.'));
  }
  if (Notification.permission === 'denied') return toast('Benachrichtigungen sind blockiert. Erlaube sie in den iPhone-Einstellungen bei AZM.');
  let step = 'Erlaubnis';
  try {
    // Erst die Erlaubnis abfragen (muss direkt nach dem Tippen passieren), dann den Rest.
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return toast('Ohne Erlaubnis keine Benachrichtigungen.');
    step = 'Schlüssel vom Server';
    const { data, error } = await C.client.functions.invoke('push', { body: { action: 'key' } });
    if (error) {
      let msg = error.message || '';
      try { const j = await error.context.json(); if (j.error) msg = j.error; } catch (e) { /* ignorieren */ }
      if (error.context && error.context.status === 404) msg = 'Die Funktion „push“ ist in Supabase noch nicht angelegt.';
      throw new Error(msg);
    }
    if (!data || !data.publicKey) throw new Error('Server hat keinen Schlüssel geliefert (buddies.sql ausgeführt?)');
    step = 'Anmeldung beim Push-Dienst';
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(data.publicKey) });
    step = 'Speichern';
    const j = sub.toJSON();
    const { error: e2 } = await C.client.from('push_subscriptions').upsert({ endpoint: j.endpoint, user_id: C.user.id, sub: j });
    if (e2) throw new Error(/push_subscriptions|schema|relation/i.test(e2.message) ? 'Tabelle fehlt, bitte buddies.sql ausführen.' : e2.message);
    pushOn = 'on';
    toast('Benachrichtigungen sind an 🔔');
    rerender();
  } catch (e) {
    // Release 2.0: verständliche Meldung zuerst; technische Angaben nur klein darunter (für den Support).
    openSheet('Hat nicht geklappt', h('div', { class: 'stack' },
      h('p', {}, 'Benachrichtigungen konnten nicht eingeschaltet werden. Bitte versuch es später noch einmal.'),
      h('p', { class: 'small muted' }, `Technische Info: ${step} – ${(e && e.message) || e}`)));
  }
}

// ---------- Anzeige ----------
const todayIdx = () => S.weekdayIndex();
function status(b) {
  const d = b.data || {};
  const today = dayKey();
  const s = (d.sessions || []).filter((x) => x.d === today).pop();
  const planned = (d.week || [])[todayIdx()];
  if (s) return { trained: true, text: `✓ Heute trainiert: ${s.name || 'Training'}`, suggest: 'great' };
  if (planned) return { trained: false, text: `Heute steht an: ${planned}`, suggest: 'go' };
  return { trained: false, text: 'Heute Ruhetag', suggest: null };
}

export function homeCard() {
  if (!on()) return null;
  if (!buddies) { load(); return null; }
  if (setupMissing) return C.profile && C.profile.is_admin ? h('div', { class: 'card hint small' }, 'Buddy-Funktion: Bitte noch buddies.sql in Supabase ausführen.') : null;
  const card = h('div', { class: 'card stack' }, h('div', { class: 'row between' }, h('h2', {}, 'Buddys'),
    h('button', { class: 'btn ghost', onclick: invite }, '+ Einladen')));
  messages.forEach((m) => card.append(h('div', { class: 'buddy-msg row' },
    h('div', { class: 'grow' }, h('strong', {}, m.from_name || 'Buddy'), h('div', {}, KINDS[m.kind] || m.kind)),
    h('button', { class: 'btn', onclick: () => dismiss(m) }, '👍'))));
  if (!buddies.length) {
    card.append(h('p', { class: 'small muted' }, 'Lade einen Kumpel ein. Ihr seht dann gegenseitig eure Trainingstage und Fortschritte und könnt euch motivieren.'),
      h('button', { class: 'btn primary block', onclick: invite }, '🤝 Buddy-Link teilen'));
  }
  if (buddies.length) card.append(challengeBlock());
  buddies.forEach((b) => {
    const st = status(b);
    const streak = (b.data && b.data.streak) || 0;
    card.append(h('div', { class: 'buddy-row' },
      h('a', { class: 'row grow', href: `#/buddy/${b.id}` },
        h('div', { class: 'grow' }, h('div', {}, h('strong', {}, b.name || 'Buddy'), streak ? h('span', { class: 'pill' }, `🔥 ${streak}`) : null),
          h('div', { class: `small ${st.trained ? 'ok' : 'muted'}` }, st.text)),
        h('span', { class: 'muted' }, '›')),
      st.suggest ? h('button', { class: 'btn block motivate', onclick: () => send(b, st.suggest) }, KINDS[st.suggest]) : null));
  });
  if (buddies.length && pushOn && pushOn !== 'on') {
    card.append(h('button', { class: 'btn ghost block', onclick: enablePush }, '🔔 Benachrichtigungen einschalten'));
  }
  return card;
}

export function renderBuddy(id, back) {
  const page = h('div', { class: 'page' }, h('div', { class: 'top' }, h('a', { class: 'btn ghost', href: '#/' }, '‹ Zurück')));
  if (!buddies) { load(); page.append(h('p', { class: 'muted' }, 'Lädt …')); return page; }
  const b = buddies.find((x) => x.id === id);
  if (!b) { page.append(h('p', { class: 'muted' }, 'Buddy nicht gefunden.')); return page; }
  const d = b.data || {};
  const st = status(b);
  page.append(h('h1', {}, b.name || 'Buddy'));

  page.append(h('div', { class: `streak ${d.streak ? '' : 'zero'}` }, h('span', { class: 'flame' }, '🔥'),
    h('div', {}, h('div', { class: 'streak-n' }, d.streak || 0), h('div', { class: 'small muted' }, 'Trainings in Folge eingehalten'))));

  // Diese Woche
  const monday = new Date(); monday.setDate(monday.getDate() - todayIdx());
  const done = new Set((d.sessions || []).map((x) => x.d));
  const weekCard = h('div', { class: 'card stack' }, h('h2', {}, 'Diese Woche'), h('div', { class: 'small muted' }, st.text));
  S.WEEKDAYS.forEach((wd, i) => {
    const day = new Date(monday); day.setDate(monday.getDate() + i);
    const k = dayKey(day);
    const planned = (d.week || [])[i];
    weekCard.append(h('div', { class: `list-row ${i === todayIdx() ? 'today' : ''}` },
      h('span', { class: 'wd' }, wd.slice(0, 2)),
      h('span', { class: `grow ${planned ? '' : 'muted'}` }, planned || 'Ruhetag'),
      done.has(k) ? h('span', { class: 'ok' }, '✓') : k < dayKey() && planned ? h('span', { class: 'muted' }, '✗') : null));
  });
  page.append(weekCard);

  // Motivieren
  page.append(h('div', { class: 'card stack' }, h('h2', {}, 'Motivieren'),
    Object.entries(KINDS).map(([k, label]) => h('button', { class: 'btn block motivate', onclick: () => send(b, k) }, label))));

  // Letzte Trainings
  const fmtD = (k) => new Date(k + 'T12:00').toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' });
  const setsText = (e) => e.c || e.s.map(([w, r]) => (w ? `${fmtKg(w)} kg × ${r}` : `${r} Wdh.`)).join(' · ');
  const showSession = (s) => openSheet(`${s.name || 'Training'} · ${fmtD(s.d)}`, h('div', { class: 'stack' },
    (s.ex || []).map((e) => h('div', { class: 'day-ex' }, h('div', {}, e.n), h('div', { class: 'muted small' }, setsText(e))))));
  const sess = (d.sessions || []).slice().reverse().slice(0, 10);
  const lastCard = h('div', { class: 'card stack' }, h('h2', {}, 'Letzte Trainings'));
  if (!sess.length) lastCard.append(h('p', { class: 'muted' }, 'Noch keine Trainings.'));
  sess.forEach((s) => lastCard.append(h('button', { class: 'list-row plain left', onclick: () => showSession(s) },
    h('span', { class: 'muted small date' }, fmtD(s.d)),
    h('span', { class: 'grow' }, s.name || 'Training', h('span', { class: 'muted small' }, ` · ${(s.ex || []).length} Übungen`)),
    h('span', { class: 'muted' }, '›'))));
  page.append(lastCard);

  // Bestwerte
  if ((d.bests || []).length) {
    page.append(h('div', { class: 'card stack' }, h('h2', {}, 'Bestwerte'),
      d.bests.map((x) => h('div', { class: 'list-row' }, h('span', { class: 'grow' }, x.n), h('strong', {}, `${fmtKg(x.w)} kg × ${x.r}`)))));
  }

  page.append(h('button', { class: 'btn ghost danger block', onclick: () => confirmSheet('Buddy entfernen?', `Ihr seht dann gegenseitig nichts mehr voneinander. Du kannst ${b.name || 'ihn'} jederzeit neu einladen.`, 'Entfernen', async () => {
    await C.client.rpc('remove_buddy', { other: b.id });
    buddies = buddies.filter((x) => x.id !== b.id);
    location.hash = '#/';
  }, true) }, 'Buddy entfernen'));
  if (b.updated_at) page.append(h('p', { class: 'small muted center' }, `Stand: ${new Date(b.updated_at).toLocaleString('de-DE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`));
  return page;
}

export function settingsRow() {
  if (!on()) return null;
  return h('div', { class: 'card stack' }, h('h2', {}, 'Buddys & Benachrichtigungen'),
    h('button', { class: 'btn block', onclick: invite }, '🤝 Buddy-Link teilen'),
    h('button', { class: 'btn block', onclick: enablePush }, pushOn === 'on' ? '🔔 Benachrichtigungen sind an' : '🔔 Benachrichtigungen einschalten'),
    h('p', { class: 'small muted' }, 'Buddys sehen deine Trainingstage, Serie, Übungen mit Gewichten und Bestwerte. Körpergewicht, Fotos und Essen bleiben privat.'));
}
