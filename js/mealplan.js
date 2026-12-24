// Ernährungsplan: 7 Tage (Mo–So), selbst erstellt oder per KI, mit Einkaufsliste.
import * as S from './store.js';
import { state, save, dayKey } from './store.js';
import * as C from './cloud.js';
import * as F from './nutrition.js';
import * as NR from './nutrition-rules.js';
import * as HC from './health-consistency.js';
import * as SG from './safety-gate.js';
import * as NC from './nutrition-check.js';
import * as RG from './request-guard.js';
import * as FD from './nutrition-engine/foods.js';
import { NUTRITION_CHECK_TRANSMIT } from './p02-dev-config.js';
import { h, openSheet, closeSheet, askNumber, askText, toast, confirmSheet } from './ui.js';

let rerender = () => {};
export const setRerender = (fn) => (rerender = fn);

const MEAL_ORDER = ['breakfast', 'lunch', 'dinner', 'snack'];
const r0 = (n) => Math.round(n || 0);
const plan = () => state.mealPlan || null;
let selDay = null; // 0–6
let tab = 'week';

function emptyPlan(name = 'Mein Ernährungsplan') {
  return { name, summary: '', days: S.WEEKDAYS.map(() => ({ meals: [] })), shopping: {}, createdAt: Date.now() };
}

const mealGrams = (m) => (m.items || []).reduce((a, it) => a + (it.grams || 0), 0);
const mealTotals = (m) => F.totals(m.items || []);
const dayTotals = (d) => d.meals.reduce((a, m) => { const t = mealTotals(m); for (const k in a) a[k] += t[k]; return a; }, { kcal: 0, protein: 0, carbs: 0, fat: 0 });
const macroLine = (t) => `${r0(t.kcal)} kcal · ${r0(t.protein)} g E · ${r0(t.carbs)} g KH · ${r0(t.fat)} g F`;

function eatenToday(m, k = dayKey()) {
  return F.N().log.some((e) => !e.deleted && e.date === k && e.planMealId === m.id);
}

function logMeal(m, k = dayKey()) {
  const ts = k === dayKey() ? Date.now() : new Date(k + 'T12:00').getTime();
  const items = JSON.parse(JSON.stringify(m.items || []));
  const entry = { id: S.uid(), ts, date: k, meal: m.meal || F.mealFor(ts), title: m.title, note: 'Aus dem Ernährungsplan', items, factor: 1, source: 'plan', planMealId: m.id };
  entry.key = F.entryKey(entry.title, entry.items);
  F.N().log.push(entry);
  save();
  toast(`${m.title} eingetragen ✓`);
  rerender();
}

// ---------- Karte auf „Essen“ ----------
export function foodCard(k = dayKey()) {
  const p = plan();
  if (!p) {
    return h('div', { class: 'card stack' }, h('div', { class: 'strong' }, '📋 Ernährungsplan'),
      h('p', { class: 'small muted' }, 'Ein Wochenplan mit Gerichten passend zu deinen Zielen, inklusive Einkaufsliste.'),
      h('div', { class: 'row', style: 'gap:8px' },
        h('button', { class: 'btn primary grow', onclick: runWizard }, '✨ Mit KI erstellen'),
        h('button', { class: 'btn grow', onclick: () => { state.mealPlan = emptyPlan(); save(); location.hash = '#/mealplan'; } }, '✍️ Selbst')));
  }
  const date = new Date(k + 'T12:00');
  const wi = S.weekdayIndex(date);
  const day = p.days[wi];
  const today = dayKey();
  const tmr = new Date(); tmr.setDate(tmr.getDate() + 1);
  const future = k > today;
  const label = k === today ? 'Heute' : k === dayKey(tmr) ? 'Morgen' : S.WEEKDAYS[wi];
  const card = h('div', { class: 'card stack' },
    h('a', { class: 'row between', href: '#/mealplan', style: 'color:inherit;text-decoration:none' },
      h('span', { class: 'strong' }, `📋 ${label} im Plan`), h('span', { class: 'small muted' }, 'Woche & Einkaufsliste ›')));
  if (!day.meals.length) card.append(h('p', { class: 'small muted' }, `Für ${label === 'Heute' || label === 'Morgen' ? label.toLowerCase() : label} steht nichts im Plan.`));
  else if (future) card.append(h('div', { class: 'small muted' }, `Geplant: ${macroLine(dayTotals(day))}`));
  sortMeals(day.meals).forEach((m) => {
    const done = eatenToday(m, k);
    card.append(h('div', { class: 'row', style: 'gap:8px' },
      h('button', { class: 'plain grow left', onclick: () => showMeal(m, wi) },
        h('div', {}, h('span', { class: 'small muted' }, `${F.MEALS[m.meal] || ''} · `), m.title),
        h('div', { class: 'small muted' }, macroLine(mealTotals(m)))),
      future ? null : done ? h('span', { class: 'ok strong' }, '✓') : h('button', { class: 'btn', onclick: () => logMeal(m, k) }, '✓ Gegessen')));
  });
  return card;
}

const sortMeals = (meals) => meals.slice().sort((a, b) => MEAL_ORDER.indexOf(a.meal) - MEAL_ORDER.indexOf(b.meal));

// ---------- Plan-Seite ----------
export function render() {
  const p = plan();
  const page = h('div', { class: 'page' }, h('div', { class: 'top' }, h('a', { class: 'btn ghost', href: '#/food' }, '‹ Essen')));
  if (!p) {
    page.append(h('h1', {}, 'Ernährungsplan'), foodCard());
    return page;
  }
  if (selDay == null) selDay = S.weekdayIndex();
  page.append(h('h1', {}, p.name || 'Ernährungsplan'));
  if (p.summary) page.append(h('p', { class: 'small muted' }, p.summary));
  page.append(h('p', { class: 'small muted allergen-note' }, 'Hinweis: Gerichte und Zutaten sind nicht auf Allergene geprüft.'));
  page.append(h('div', { class: 'seg' },
    h('button', { class: `btn ${tab === 'week' ? 'primary' : ''}`, onclick: () => { tab = 'week'; rerender(); } }, '📅 Woche'),
    h('button', { class: `btn ${tab === 'shop' ? 'primary' : ''}`, onclick: () => { tab = 'shop'; rerender(); } }, '🛒 Einkaufsliste')));
  if (tab === 'shop') { page.append(shoppingCard(p)); return page; }

  page.append(h('div', { class: 'wd-pick' }, S.WEEKDAYS.map((wd, i) => h('button', {
    class: `btn ${i === selDay ? 'primary' : ''} ${i === S.weekdayIndex() ? 'today' : ''}`, onclick: () => { selDay = i; rerender(); },
  }, wd.slice(0, 2)))));

  const day = p.days[selDay];
  const tt = dayTotals(day);
  const tg = F.N().targets;
  page.append(h('div', { class: 'card stack' },
    h('div', { class: 'row between' }, h('h2', {}, S.WEEKDAYS[selDay]), h('span', { class: 'small muted' }, `${r0(tt.kcal)}${tg ? ` / ${tg.kcal}` : ''} kcal`)),
    h('div', { class: 'small muted' }, `${r0(tt.protein)}${tg ? `/${tg.protein}` : ''} g Eiweiß · ${r0(tt.carbs)} g KH · ${r0(tt.fat)} g Fett`),
    sortMeals(day.meals).map((m) => h('button', { class: 'list-row plain left', onclick: () => showMeal(m, selDay) },
      h('span', { class: 'grow' }, h('div', {}, h('span', { class: 'small muted' }, `${F.MEALS[m.meal] || ''} · `), m.title),
        h('div', { class: 'small muted' }, macroLine(mealTotals(m)), p.sleeve ? ` · ${r0(mealGrams(m))} g` : '',
          p.sleeve && mealGrams(m) > p.sleeve.portion * 1.1 ? h('span', { class: 'warn' }, ' zu viel?') : null)), h('span', { class: 'muted' }, '›'))),
    !day.meals.length ? h('p', { class: 'muted small' }, 'Noch keine Mahlzeiten an diesem Tag.') : h('p', { class: 'muted small' }, 'Tippe auf ein Gericht, um Mengen, Zutaten oder den Tag zu ändern.'),
    h('button', { class: 'btn block', onclick: () => addMeal(selDay) }, '+ Mahlzeit hinzufügen'),
    day.meals.length ? h('button', { class: 'btn ghost block', onclick: () => copyDay(selDay) }, '⧉ Tag auf andere Tage kopieren') : null));

  page.append(h('div', { class: 'card stack' },
    h('button', { class: 'btn block', onclick: runWizard }, '✨ Neuen Plan mit KI erstellen'),
    h('button', { class: 'btn ghost block', onclick: () => askText('Name des Plans', p.name, (v) => { if (v) { p.name = v; save(); rerender(); } }) }, '✎ Plan umbenennen'),
    h('button', { class: 'btn ghost danger block', onclick: () => confirmSheet('Plan löschen?', 'Der Ernährungsplan und die Einkaufsliste werden gelöscht. Dein Essens-Tagebuch bleibt.', 'Löschen', () => { state.mealPlan = null; save(); location.hash = '#/food'; }, true) }, 'Plan löschen')));
  return page;
}

function showMeal(m, di) {
  const p = plan();
  openSheet(m.title, (close) => h('div', { class: 'stack' },
    h('div', { class: 'small muted' }, `${S.WEEKDAYS[di]} · ${F.MEALS[m.meal] || ''} · ${macroLine(mealTotals(m))}`),
    (m.items || []).map((it, idx) => h('div', { class: 'list-row' },
      h('button', { class: 'plain grow left', onclick: () => askNumber(`${it.name} (g)`, it.grams, (v) => {
        if (!v) return;
        const f = it.grams ? v / it.grams : 1;
        for (const k of ['kcal', 'protein', 'carbs', 'fat']) it[k] = (it[k] || 0) * f;
        it.grams = v; save(); close(); showMeal(m, di); rerender();
      }, { unit: 'g' }) }, h('div', {}, it.name), h('div', { class: 'small muted' }, `${r0(it.grams)} g · ${r0(it.kcal)} kcal · ${r0(it.protein)} g E ✎`)),
      h('button', { class: 'btn icon', onclick: () => { m.items.splice(idx, 1); save(); close(); showMeal(m, di); rerender(); } }, '✕'))),
    h('div', { class: 'add-row' },
      h('button', { class: 'btn', onclick: () => { close(); addIngredient(m, di); } }, '+ Zutat'),
      h('button', { class: 'btn', onclick: () => { close(); replaceMeal(m, di); } }, '⇄ Ersetzen'),
      h('button', { class: 'btn', onclick: () => { close(); moveMeal(m, di, false); } }, '→ Verschieben'),
      h('button', { class: 'btn', onclick: () => { close(); moveMeal(m, di, true); } }, '⧉ Kopieren')),
    recipeBlock(m, di, close),
    di === S.weekdayIndex() ? (eatenToday(m) ? h('p', { class: 'ok' }, '✓ Heute gegessen') : h('button', { class: 'btn primary block', onclick: () => { close(); logMeal(m); } }, '✓ Gegessen')) : null,
    h('button', { class: 'btn block', onclick: () => askText('Name des Gerichts', m.title, (v) => { if (v) { m.title = v; save(); rerender(); } }) }, '✎ Umbenennen'),
    h('div', { class: 'chips' }, MEAL_ORDER.map((k) => h('button', { class: `btn ${m.meal === k ? 'primary' : ''}`, onclick: () => { m.meal = k; save(); close(); showMeal(m, di); rerender(); } }, F.MEALS[k]))),
    h('button', { class: 'btn danger block', onclick: () => { p.days[di].meals = p.days[di].meals.filter((x) => x !== m); save(); close(); rerender(); } }, 'Aus dem Plan entfernen')));
}

function recipeBlock(m, di, close) {
  const r = m.recipe;
  if (r && Array.isArray(r.steps) && r.steps.length) {
    return h('div', { class: 'card inner stack recipe' },
      h('div', { class: 'row between' }, h('strong', {}, '👨‍🍳 Zubereitung'), h('span', { class: 'small muted' }, r.minutes ? `ca. ${Math.round(r.minutes)} Min.` : '')),
      r.tools && r.tools.length ? h('div', { class: 'small muted' }, `Du brauchst: ${r.tools.join(', ')}`) : null,
      h('ol', { class: 'steps' }, r.steps.map((st) => h('li', {}, st))),
      r.tips ? h('p', { class: 'small muted' }, '💡 ', r.tips) : null,
      h('button', { class: 'btn ghost block', onclick: () => { close(); loadRecipe(m, di, true); } }, '↻ Anleitung neu erstellen'));
  }
  return h('div', { class: 'card inner stack' },
    m.prep ? h('p', { class: 'small' }, '👨‍🍳 ', m.prep) : null,
    h('button', { class: 'btn block', onclick: () => { close(); loadRecipe(m, di); } }, '📖 Genaue Kochanleitung'));
}

/** P0.1d: Ernährungs-Safety vor jeder automatisierten Empfehlung (nur mit Integration; sonst unverändert). true = gesperrt. */
/** @param {string} purpose */
function nutritionBlocked(purpose) {
  const r = SG.nutritionAccess(state, purpose);
  if (!r.blocked) return false;
  /** @type {[string, () => void][]} */
  const extra = r.category === 'clarification' || r.category === 'restricted' ? [['Sicherheitsangaben öffnen', () => { import('./safety-profile-ui.js').then((m) => m.openProfile()).catch(() => {}); }]] : [];
  SG.showNutritionBlock(r, extra);
  return true;
}

// P0.2: asynchrone KI-Ergebnisse nur im unveränderten Kontext, bei unveränderter Safety-Lage und ohne Doppelanfragen.
const guards = RG.createRequestGuards({
  context: () => S.contextToken(), isCurrent: (c) => S.contextIsCurrent(c),
  userId: () => (C.user ? C.user.id : null), safetySig: () => SG.safetySignature(state),
});
/** Ergebnis verwerfen, wenn sich etwas geändert hat; true = verworfen (Hinweis gezeigt). @param {any} g */
function discarded(g) {
  const v = g.check();
  if (v.ok) return false;
  closeSheet(); toast(RG.discardText(v.reason));
  return true;
}

/**
 * P0.2 (C-99/C-100): Ernährungs-Warncheck für genau diese Anfrage. Nur mit NUTRITION_CHECK_TRANSMIT (Standard aus).
 * Vier Fragen ohne Vorauswahl; ein „Ja“ bei Notfall/Dringend/Stop wirkt sofort (lokal aufbewahrt, Anzeige mit Vorrang).
 * Rückgabe {ok:true, check} nur bei vier „Nein“. Wirft nie. @param {'meal_plan'|'recipe'} purpose
 */
export function askNutritionCheck(purpose) {
  return new Promise((resolve) => {
    const c = NC.newNutritionCheck(purpose, Date.now());
    const checkId = `nc-${S.uid()}`;
    let done = false;
    const finish = (/** @type {any} */ r) => { if (!done) { done = true; resolve(r); } };
    const stop = (/** @type {{state: string, codes: string[]}} */ ev) => {
      SG.retainNutritionCheck(state, NC.retentionSource(c, checkId)); save({ silent: true });
      finish({ ok: false, reason: ev.state });
      const d = SG.currentNotice(state);
      if (ev.state === 'acute' && d) return SG.showSafety(d, null, [], { 'data-nutrition-code': ev.codes[0], 'data-nutrition-category': 'check' });
      openSheet('Erst klären', h('div', { class: 'stack', 'data-code': 'NUTRITION_CHECK_STOP', 'data-nutrition-code': ev.codes[0] || '' },
        h('p', {}, ev.state === 'changed' ? 'Du hast eine neue Einschränkung oder Änderung deiner Gesundheit angegeben. Bitte aktualisiere zuerst deine Sicherheitsangaben.' : 'Ohne klare Antworten erstellt AZM keine KI-Ernährungsempfehlung. Du kannst dein Essen weiterhin selbst eintragen.'),
        h('p', { class: 'small muted' }, 'Das ist keine medizinische Bewertung.')));
    };
    openSheet('Kurzer Sicherheitscheck', (/** @type {() => void} */ close) => {
      const submit = h('button', { class: 'btn primary block', disabled: true, 'data-code': 'NUTRITION_CHECK_SUBMIT', onclick: () => {
        const ev = NC.evaluate(c);
        if (ev.state === 'clear') { finish({ ok: true, check: c }); close(); return; }
        if (ev.state === 'incomplete') return;
        stop(ev);
      } }, 'Weiter');
      return h('div', { class: 'stack', 'data-code': 'NUTRITION_CHECK' },
        h('p', { class: 'small muted' }, 'Gilt nur für diese eine Anfrage. Es gibt keine Vorauswahl.'),
        ...NC.NUTRITION_CHECK_FIELDS.map((f) => {
          const row = h('div', { class: 'chips', 'data-field': f });
          for (const v of NC.NUTRITION_CHECK_ANSWERS) row.append(h('button', { class: 'chip', 'data-value': v, onclick: (/** @type {any} */ e) => {
            NC.answer(c, f, v);
            for (const b of row.children) b.classList.toggle('sel', b === e.currentTarget);
            const ev = NC.evaluate(c);
            if (ev.state === 'acute') { stop(ev); return; }
            submit.disabled = ev.state === 'incomplete';
          } }, SG.ANSWER_TEXTS[/** @type {keyof typeof SG.ANSWER_TEXTS} */ (v)]));
          return h('div', { class: 'stack' }, h('strong', {}, SG.CHECK_FIELD_TEXTS[/** @type {keyof typeof SG.CHECK_FIELD_TEXTS} */ (f)]), row);
        }),
        submit);
    }, { onClose: () => finish({ ok: false, reason: 'cancelled' }) });
  });
}

async function loadRecipe(m, di, force = false) {
  if (!C.enabled || !C.user) return toast('Dafür musst du angemeldet sein.');
  const p = plan();
  const key = (m.title || '').trim().toLowerCase();
  // Gleiches Gericht woanders im Plan schon mit Anleitung? Dann übernehmen (vorhandene Anleitung, keine neue Empfehlung).
  if (!force) {
    const same = p.days.flatMap((d) => d.meals).find((x) => x !== m && x.recipe && (x.title || '').trim().toLowerCase() === key);
    if (same) { m.recipe = JSON.parse(JSON.stringify(same.recipe)); save(); return showMeal(m, di); }
  }
  if (nutritionBlocked('recipe')) return;
  let chk = null;
  if (NUTRITION_CHECK_TRANSMIT) {
    const r = await askNutritionCheck('recipe');
    if (!r.ok) return;
    chk = r.check;
    if (nutritionBlocked('recipe')) return;
  }
  const g = guards.begin(`recipe:${m.id || key}`);
  if (!g) return toast('Die Anleitung wird schon erstellt, oder die Sicherheitslage ist gerade nicht lesbar.');
  openSheet('KI schreibt die Anleitung …', h('div', { class: 'stack center' }, h('div', { class: 'spinner' }), h('p', { class: 'muted small' }, 'Dauert meist 10 bis 30 Sekunden.')));
  try {
    const body = NC.attachCheck({ kind: 'recipe', title: m.title, prep: m.prep, items: (m.items || []).map((x) => ({ name: x.name, grams: x.grams })) }, chk, NUTRITION_CHECK_TRANSMIT);
    const { data, error } = await C.client.functions.invoke('generate-plan', { body });
    // P0.2: Kontext, Konto und Safety-Lage vor jeder Anzeige/Speicherung erneut prüfen (auch für Fehlerantworten).
    if (discarded(g)) return;
    if (error) {
      let msg = 'Die KI ist gerade nicht erreichbar.';
      let j = null;
      try { j = await error.context.json(); if (j.error) msg = j.error; } catch (e) { /* ignorieren */ }
      if (j && j.safety && j.safety.blocked === true) { closeSheet(); SG.showServerNutritionBlock(j, msg); return; }
      throw new Error(msg);
    }
    if (!data || !Array.isArray(data.steps) || !data.steps.length) throw new Error('Die KI hat keine Anleitung geliefert. Ist die Funktion „generate-plan“ schon neu deployed?');
    const recipe = { minutes: Number(data.minutes) || 0, tools: (data.tools || []).map(String).slice(0, 8), steps: data.steps.map(String).slice(0, 12), tips: String(data.tips || '') };
    // P0.2: unmittelbar vor dem Speichern: Safety erneut prüfen; Plan und Gericht müssen noch dieselben sein.
    if (nutritionBlocked('recipe')) return;
    if (plan() !== p || !p.days.some((/** @type {any} */ d) => d.meals.includes(m))) { closeSheet(); return toast('Der Plan hat sich inzwischen geändert. Die Anleitung wurde nicht übernommen.'); }
    for (const x of p.days.flatMap((d) => d.meals)) if ((x.title || '').trim().toLowerCase() === key) x.recipe = recipe;
    m.recipe = recipe;
    save(); closeSheet(); showMeal(m, di);
  } catch (e) {
    closeSheet();
    openSheet('Hat nicht geklappt', h('p', {}, e.message || 'Fehler'));
  } finally { g.end(); }
}

// ---------- Nachträglich ändern ----------
const changed = (m) => { delete m.recipe; save(); rerender(); };

function addIngredient(m, di) {
  openSheet(`Zutat zu „${m.title}“`, (close) => h('div', { class: 'stack' },
    h('button', { class: 'btn primary block left', onclick: () => { close(); textMeal(di, (x) => { m.items = [...(m.items || []), ...(x.items || [])]; changed(m); showMeal(m, di); toast('Hinzugefügt'); }, 'Zutat beschreiben', 'z. B. 30 g Walnüsse oder 1 EL Olivenöl'); } },
      h('span', { class: 'grow' }, h('div', {}, '✍️ Beschreiben, KI rechnet'), h('div', { class: 'small' }, 'z. B. „30 g Walnüsse“'))),
    h('button', { class: 'btn block left', onclick: () => { close(); manualMeal((x) => { m.items = [...(m.items || []), ...x.items]; changed(m); showMeal(m, di); toast('Hinzugefügt'); }, 'Zutat eingeben', true); } },
      h('span', { class: 'grow' }, h('div', {}, '🔢 Werte selbst eingeben'), h('div', { class: 'small muted' }, 'Name, Menge, Kalorien und Makros')))));
}

function replaceMeal(m, di) {
  addMeal(di, (x) => { const keep = { id: m.id, meal: m.meal }; for (const k of Object.keys(m)) delete m[k]; Object.assign(m, { prep: '' }, x, keep); save(); rerender(); toast('Gericht ersetzt'); }, 'Gericht ersetzen');
}

function moveMeal(m, di, copy) {
  const p = plan();
  openSheet(copy ? 'Kopieren nach …' : 'Verschieben nach …', (close) => h('div', { class: 'stack' },
    h('div', { class: 'wd-pick' }, S.WEEKDAYS.map((wd, i) => h('button', { class: 'btn', disabled: i === di, onclick: () => {
      if (copy) p.days[i].meals.push({ ...JSON.parse(JSON.stringify(m)), id: S.uid() });
      else { p.days[di].meals = p.days[di].meals.filter((x) => x !== m); p.days[i].meals.push(m); }
      save(); close(); rerender(); toast(`${copy ? 'Kopiert' : 'Verschoben'} nach ${wd}`);
    } }, wd.slice(0, 2))))));
}

function copyDay(di) {
  const p = plan();
  const sel = new Set();
  openSheet(`${S.WEEKDAYS[di]} kopieren nach …`, (close) => {
    const wrap = h('div', { class: 'wd-pick' });
    const draw = () => wrap.replaceChildren(...S.WEEKDAYS.map((wd, i) => h('button', {
      class: `btn ${sel.has(i) ? 'primary' : ''}`, disabled: i === di,
      onclick: () => { sel.has(i) ? sel.delete(i) : sel.add(i); draw(); },
    }, wd.slice(0, 2))));
    draw();
    return h('div', { class: 'stack' }, h('p', { class: 'small muted' }, 'Die Mahlzeiten der gewählten Tage werden ersetzt.'), wrap,
      h('button', { class: 'btn primary block', onclick: () => {
        for (const i of sel) p.days[i].meals = p.days[di].meals.map((m) => ({ ...JSON.parse(JSON.stringify(m)), id: S.uid() }));
        save(); close(); rerender(); toast('Kopiert');
      } }, 'Kopieren'));
  });
}

function addMeal(di, onPick, title = 'Mahlzeit hinzufügen') {
  const p = plan();
  const push = onPick || ((m) => { p.days[di].meals.push({ id: S.uid(), prep: '', ...m }); save(); rerender(); });
  openSheet(title, (close) => h('div', { class: 'stack' },
    h('button', { class: 'btn primary block left', onclick: () => { close(); textMeal(di, push); } },
      h('span', { class: 'grow' }, h('div', {}, '✍️ Beschreiben, KI rechnet'), h('div', { class: 'small' }, 'z. B. „100 g Haferflocken, 300 ml Milch, 1 Banane“'))),
    h('button', { class: 'btn block left', onclick: () => { close(); fromLog(push); } },
      h('span', { class: 'grow' }, h('div', {}, '↺ Aus deinem Essens-Tagebuch'), h('div', { class: 'small muted' }, 'Gerichte, die du schon eingetragen hast'))),
    h('button', { class: 'btn block left', onclick: () => { close(); manualMeal(push); } },
      h('span', { class: 'grow' }, h('div', {}, '🔢 Werte selbst eingeben'), h('div', { class: 'small muted' }, 'Name, Kalorien und Makros')))));
}

function textMeal(di, push, title = 'Gericht beschreiben', ph = 'z. B. 200 g Hähnchenbrust, 150 g Reis, Brokkoli') {
  if (!C.user) return toast('Dafür musst du angemeldet sein.');
  openSheet(title, (close) => {
    const ta = h('textarea', { class: 'text-input', rows: 3, placeholder: ph });
    setTimeout(() => ta.focus(), 50);
    return h('div', { class: 'stack' }, ta, h('button', { class: 'btn primary block', onclick: async () => {
      const text = ta.value.trim();
      if (!text) return;
      close();
      openSheet('KI rechnet …', h('div', { class: 'stack center' }, h('div', { class: 'spinner' })));
      try {
        const { data, error } = await C.client.functions.invoke('analyze-food', { body: { text } });
        if (error || !data || !data.is_food) throw new Error('Konnte nicht berechnet werden.');
        closeSheet();
        push({ meal: guessMeal(di), title: data.title, items: data.items });
      } catch (e) { closeSheet(); toast(e.message); }
    } }, 'Berechnen'));
  });
}

const guessMeal = (di) => { const have = new Set(plan().days[di].meals.map((m) => m.meal)); return MEAL_ORDER.find((k) => !have.has(k)) || 'snack'; };

function fromLog(push) {
  const seen = new Map();
  for (const e of F.N().log.slice().reverse()) if (!e.deleted && !seen.has(e.title)) seen.set(e.title, e);
  const list = [...seen.values()].slice(0, 30);
  openSheet('Aus dem Tagebuch', (close) => h('div', { class: 'stack' },
    list.length ? list.map((e) => h('button', { class: 'list-row plain left', onclick: () => {
      close();
      const items = JSON.parse(JSON.stringify(e.items)).map((it) => { for (const k of ['grams', 'kcal', 'protein', 'carbs', 'fat']) it[k] = (it[k] || 0) * (e.factor || 1); return it; });
      push({ meal: e.meal || 'snack', title: e.title, items });
    } }, h('span', { class: 'grow' }, h('div', {}, e.title), h('div', { class: 'small muted' }, macroLine(F.totals(e.items, e.factor))))))
      : h('p', { class: 'muted' }, 'Noch nichts eingetragen.')));
}

function manualMeal(push, title = 'Werte eingeben', withGrams = false) {
  openSheet(title, (close) => {
    const f = (ph, mode = 'decimal') => h('input', { class: 'text-input', type: 'text', inputmode: mode, placeholder: ph });
    const name = h('input', { class: 'text-input', type: 'text', placeholder: withGrams ? 'Name, z. B. Walnüsse' : 'Name, z. B. Proteinshake' });
    const grams = withGrams ? f('Menge in g', 'numeric') : null;
    const kcal = f('kcal', 'numeric'), p = f('Eiweiß g'), c = f('Kohlenhydrate g'), fat = f('Fett g');
    const num = (x) => (x ? parseFloat(String(x.value).replace(',', '.')) || 0 : 0);
    return h('div', { class: 'stack' }, name, grams, kcal, p, c, fat,
      h('button', { class: 'btn primary block', onclick: () => {
        if (!name.value.trim()) return toast('Bitte einen Namen eingeben');
        close();
        push({ meal: 'snack', title: name.value.trim(), items: [{ name: name.value.trim(), grams: num(grams), kcal: num(kcal), protein: num(p), carbs: num(c), fat: num(fat) }] });
      } }, 'Hinzufügen'));
  });
}

// ---------- Einkaufsliste ----------
// Aus dem aktuellen Plan berechnet (nichts doppelt gespeichert): Zutaten je Lebensmittel zusammengezählt, nach
// Supermarkt-Bereich gruppiert. Abgehakt wird je Eintrag (p.shopping[key]). Teilen als Text (Teilen-Menü, sonst kopieren).
const normName = (n) => String(n || '').trim().replace(/\s+/g, ' ');
function shopDayIdx(p) {
  const n = p.shopDays || 7;
  if (n >= 7) return [0, 1, 2, 3, 4, 5, 6];
  const today = (new Date().getDay() + 6) % 7;
  return Array.from({ length: n }, (_, i) => (today + i) % 7);
}
// Zutat → Datensatz der Lebensmitteldatenbank (gleicher Name ohne Klammerzusatz, Umlaute egal). Damit werden z. B.
// „Haferflocken“ und „Haferflocken (trocken)“ zusammengezählt und nach ihrer Kategorie einsortiert.
const bare = (n) => FD.searchForms(String(n || '').replace(/\([^)]*\)/g, ' '))[0];
let FOOD_BY_NAME = null;
function foodForName(name) {
  if (!FOOD_BY_NAME) { FOOD_BY_NAME = new Map(); for (const f of FD.searchableFoods()) { const b = bare(f.name_de); if (b && !FOOD_BY_NAME.has(b)) FOOD_BY_NAME.set(b, f); } }
  return FOOD_BY_NAME.get(bare(name)) || null;
}
export function shoppingList(p) {
  const map = new Map();
  const idx = new Set(shopDayIdx(p));
  p.days.filter((_, i) => idx.has(i)).forEach((d) => d.meals.forEach((m) => (m.items || []).forEach((it) => {
    const nameKey = normName(it.name).toLowerCase();
    if (!nameKey) return;
    const food = foodForName(it.name);
    const key = food ? `fd:${food.id}` : nameKey;
    const cur = map.get(key) || { name: normName(it.name), grams: 0, count: 0, aliases: [], category: food ? food.category : null };
    cur.grams += Number(it.grams) > 0 ? Number(it.grams) : 0;
    cur.count++;
    if (key !== nameKey && !cur.aliases.includes(nameKey)) cur.aliases.push(nameKey);
    map.set(key, cur);
  })));
  return [...map.entries()].map(([key, v]) => ({ key, ...v, aisle: aisleOf(v.name, v.category) })).sort((a, b) => a.name.localeCompare(b.name, 'de'));
}
const AISLES = [
  ['🥦 Obst & Gemüse', /apfel|banane|beere|orange|zitrone|limette|kiwi|mango|ananas|traube|birne|pfirsich|obst|gemüse|salat|tomate|gurke|paprika|zwiebel|knoblauch|karotte|möhre|brokkoli|blumenkohl|zucchini|spinat|kartoffel|süßkartoffel|pilz|champignon|avocado|aubergine|lauch|sellerie|kohl|rucola|ingwer|petersilie|basilikum|kräuter|frühlingszwiebel|grüne bohnen|bohnen, grün|zuckerschote|erbsen tk|mais/i],
  ['🥩 Fleisch & Fisch', /hähnchen|huhn|pute|rind|hack|steak|schwein|lamm|fleisch|lachs|thunfisch|fisch|garnel|shrimp|kabeljau|forelle|seelachs|wurst|schinken|bacon|filet/i],
  ['🧀 Kühlregal', /milch|joghurt|quark|skyr|käse|feta|mozzarella|frischkäse|hüttenkäse|butter|sahne|ei\b|eier|tofu|tempeh|hummus|kefir|buttermilch|schmand/i],
  ['🍞 Brot & Backwaren', /brot|brötchen|toast|wrap|tortilla|bagel|knäcke/i],
  ['🍝 Nudeln, Reis & Getreide', /reis|nudel|pasta|spaghetti|haferflocken|hafer|müsli|couscous|bulgur|quinoa|mehl|grieß|cornflakes|linsen|kichererbsen|bohnen|gnocchi/i],
  ['🥫 Konserven & Vorrat', /dose|passiert|tomatenmark|brühe|soße|sauce|ketchup|senf|öl|essig|honig|zucker|salz|pfeffer|gewürz|nuss|nüsse|mandel|erdnuss|cashew|walnuss|samen|chia|leinsamen|rosine|schokolade|marmelade|sirup|kokos/i],
  ['🧊 Tiefkühl', /tk|tiefkühl|gefroren/i],
  ['🥤 Getränke & Shakes', /wasser|saft|proteinpulver|whey|getränk|kaffee|tee/i],
];
const OTHER = '🛒 Sonstiges';
const AISLE_NAMES = [...AISLES.map(([a]) => a), OTHER];
// Kategorie der Lebensmitteldatenbank → Bereich (vor der Wortsuche). Aufstriche/Nussmus und Kokosmilch stehen im Vorrat.
const CATEGORY_AISLE = { fruit: 0, vegetable: 0, vegetable_starchy: 0, poultry: 1, meat: 1, fish: 1, seafood: 1, dairy: 2, cheese: 2, egg: 2, soy: 2, bread: 3, grain: 4, legume: 4, nut_seed: 5, fat_oil: 5, sweet: 5 };
const VORRAT = /erdnussbutter|erdnusscreme|nussmus|mandelmus|kokosmilch/i;
export function aisleOf(name, category = null) {
  if (VORRAT.test(name)) return AISLES[5][0];
  if (/tiefgefroren|tiefgekühlt|\btk\b/i.test(name)) return AISLES[6][0];
  if (category && category in CATEGORY_AISLE) return AISLES[CATEGORY_AISLE[category]][0];
  for (const [a, re] of AISLES) if (re.test(name)) return a;
  return OTHER;
}
const fmtAmount = (g) => (g >= 1000 ? `${(Math.round(g / 100) / 10).toLocaleString('de-DE')} kg` : g > 0 ? `${Math.round(g)} g` : '');
const isChecked = (p, x) => !!p.shopping[x.key] || (x.aliases || []).some((a) => p.shopping[a]);
/** Text zum Teilen: offene Zutaten nach Bereich. */
export function shoppingText(p) {
  p.shopping = p.shopping || {};
  const open = shoppingList(p).filter((x) => !isChecked(p, x));
  const body = AISLE_NAMES.map((a) => { const items = open.filter((x) => x.aisle === a); return items.length ? `${a}\n` + items.map((x) => `• ${x.name}${x.grams ? ` (${fmtAmount(x.grams)})` : ''}`).join('\n') : ''; }).filter(Boolean).join('\n\n');
  return `Einkaufsliste:\n${body || 'Alles erledigt.'}`;
}
async function shareShopping(p) {
  const t = shoppingText(p);
  if (navigator.share) { try { await navigator.share({ title: 'Einkaufsliste', text: t }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(t); toast('Liste kopiert'); return; } catch { /* kein Zugriff auf die Zwischenablage */ }
  // Letzter Weg: Text zum Markieren und Kopieren anzeigen.
  openSheet('Einkaufsliste', (close) => {
    const ta = h('textarea', { class: 'text-input', rows: 12, readonly: true, 'data-share-text': '1' }, t);
    setTimeout(() => { ta.focus(); ta.select(); }, 50);
    return h('div', { class: 'stack' }, h('p', { class: 'small muted' }, 'Teilen geht hier nicht. Markiere den Text und kopiere ihn.'), ta, h('button', { class: 'btn block', onclick: close }, 'Fertig'));
  });
}
/** Einkaufsliste direkt öffnen (z. B. vom Essen-Tab). */
export function showShopping() { tab = 'shop'; location.hash = '#/mealplan'; rerender(); }
let showDone = false;

function shoppingCard(p) {
  p.shopping = p.shopping || {};
  const list = shoppingList(p);
  const open = list.filter((x) => !isChecked(p, x));
  const done = list.filter((x) => isChecked(p, x));
  const toggle = (x) => { const on = !isChecked(p, x); p.shopping[x.key] = on; for (const a of x.aliases || []) delete p.shopping[a]; save(); rerender(); };
  const row = (x) => h('button', { class: `list-row plain left shop ${isChecked(p, x) ? 'done' : ''}`, 'data-shop': x.key, onclick: () => toggle(x) },
    h('span', { class: `cb ${isChecked(p, x) ? 'on' : ''}` }), h('span', { class: 'grow' }, x.name), h('span', { class: 'small muted' }, fmtAmount(x.grams)));
  return h('div', { class: 'card stack', 'data-code': 'SHOPPING' },
    h('div', { class: 'row between' }, h('h2', {}, (p.shopDays || 7) >= 7 ? 'Für die ganze Woche' : `Für die nächsten ${p.shopDays} Tage`), h('span', { class: 'small muted', 'data-open': String(open.length) }, `${open.length} offen`)),
    h('div', { class: 'chips' }, [[3, '3 Tage'], [5, '5 Tage'], [7, 'Ganze Woche']].map(([n, l]) => h('button', { class: `chip ${(p.shopDays || 7) === n ? 'sel' : ''}`, onclick: () => { p.shopDays = n; save(); rerender(); } }, l))),
    (p.shopDays || 7) < 7 ? h('p', { class: 'small muted' }, `Ab heute: ${shopDayIdx(p).map((i) => S.WEEKDAYS[i].slice(0, 2)).join(', ')}`) : null,
    list.length ? null : h('p', { class: 'muted' }, 'Noch keine Zutaten im Plan.'),
    list.length && !open.length ? h('p', { class: 'ok' }, '✓ Alles eingekauft.') : null,
    AISLE_NAMES.map((a) => { const items = open.filter((x) => x.aisle === a); return items.length ? [h('div', { class: 'group-label', 'data-aisle': a }, a), items.map(row)] : null; }),
    // Erledigte Zutaten eingeklappt („Mehr anzeigen“), damit die offene Liste kurz bleibt.
    done.length ? h('button', { class: 'btn ghost block small', 'data-done-toggle': '1', onclick: () => { showDone = !showDone; rerender(); } }, showDone ? `✓ Erledigt ausblenden` : `✓ Erledigt (${done.length}) – Mehr anzeigen`) : null,
    showDone ? done.map(row) : null,
    list.length ? h('button', { class: 'btn block', 'data-share': '1', onclick: () => shareShopping(p) }, '📤 Liste teilen') : null,
    done.length ? h('button', { class: 'btn ghost block', onclick: () => { p.shopping = {}; save(); rerender(); } }, '↺ Alle Haken entfernen') : null,
    h('p', { class: 'small muted' }, `Mengen sind roh/ungekocht für ${(p.shopDays || 7) >= 7 ? '7 Tage' : `${p.shopDays} Tage`} zusammengerechnet.`));
}

// ---------- KI-Assistent ----------
// Ab v1.68: Der KI-Plan nutzt nur Ziele, die nach js/nutrition-rules.js aus dem Bedarfsrechner berechnet werden
// (der Server rechnet sie selbst nach). Eigene Werte und Sonderfälle (u. a. Schlauchmagen) bekommen keinen KI-Plan.
const DIETS = [['all', 'Ich esse alles'], ['nopork', 'Kein Schweinefleisch'], ['pesc', 'Pescetarisch', 'Fisch ja, Fleisch nein'], ['veg', 'Vegetarisch'], ['vegan', 'Vegan']];
const MEALCOUNT = [[3, '3 Mahlzeiten'], [4, '4 Mahlzeiten', '3 Hauptmahlzeiten + 1 Snack'], [5, '5 Mahlzeiten', '3 Hauptmahlzeiten + 2 Snacks']];
const EFFORTS = [['quick', 'Schnell', 'max. 15 Minuten, Meal-Prep'], ['normal', 'Normal', 'bis 30 Minuten'], ['cook', 'Ich koche gern', 'auch aufwendiger']];
const GOAL_LABEL = { gain: 'Muskeln aufbauen', keep: 'Gewicht halten', lose: 'Abnehmen' };

/**
 * Das Tagesziel für den KI-Plan: dasselbe wie im Essen-Tab (F.todayTarget), nur berechnete Ziele mit allen vier Werten.
 * Eigene Werte (manual) gehen nicht mit; dann rechnet der Server mit der Engine-Formel. null = keins.
 */
export function mealDayTarget() {
  let t = null; try { t = F.todayTarget(); } catch { return null; }
  if (!t || t.kind === 'manual') return null;
  const ok = ['kcal', 'protein', 'carbs', 'fat'].every((k) => typeof t[k] === 'number' && Number.isFinite(t[k]));
  return ok ? { kcal: t.kcal, protein: t.protein, carbs: t.carbs, fat: t.fat } : null;
}

/**
 * Anfrage an generate-plan (kind meal, Version 2): Angaben aus dem Bedarfsrechner für die Sicherheitsprüfung und das
 * Tagesziel der App (dayTarget, AZM 2.0.4). Der Server prüft dayTarget auf Plausibilität und nutzt es, sonst rechnet er
 * selbst mit derselben Formel wie die Engine. targets (alte Berechnung) gehen nur für ältere Functions mit; sie werden ignoriert.
 */
export function buildMealRequest(a, prof, calc = null, dayTarget = mealDayTarget()) {
  return {
    kind: 'meal', version: 2,
    profile: F.profileOf(prof),
    safety: prof && prof.safety ? { ...F.safetyOf(prof.safety), confirmed: a.confirmed === true } : null,
    foodAllergy: typeof a.foodAllergy === 'boolean' ? a.foodAllergy : null,
    diet: a.diet ?? null, meals: a.meals ?? null, effort: a.effort ?? null, extra: String(a.extra || '').slice(0, 600),
    ...(calc ? { targets: { ...calc } } : {}),
    ...(dayTarget ? { dayTarget: { ...dayTarget } } : {}),
  };
}

export function runWizard() {
  if (!C.enabled || !C.user) return toast('Bitte zuerst anmelden.');
  if (nutritionBlocked('meal_plan')) return;
  const n = F.N();
  const prof = n.profile;
  if (!prof || !prof.safety) {
    return confirmSheet('Erst deinen Bedarf ermitteln', 'Für den KI-Ernährungsplan braucht AZM deinen geprüften Bedarf aus dem Bedarfsrechner. Das sind ein paar kurze Fragen.', 'Bedarf ermitteln', () => F.runQuestionnaire());
  }
  const saved = state.mealPlanAnswers || {};
  // foodAllergy hat keine Vorgabe: Die Frage muss in jedem Durchgang beantwortet werden.
  const a = { diet: saved.diet ?? 'all', meals: [3, 4, 5].includes(saved.meals) ? saved.meals : 4, effort: saved.effort ?? 'normal', extra: saved.extra || '', foodAllergy: null, confirmed: false };
  let calc = null;
  // Widersprüchliche, frühere oder veraltete Gesundheitsangaben müssen erst im Bedarfsrechner bestätigt werden.
  const hc = F.healthCheck();
  const pending = HC.findingsFor(hc, 'meal').filter((x) => x.topic !== 'allergy');
  if (pending.length) {
    return openSheet('Bitte Angaben bestätigen', (close) => h('div', { class: 'stack', 'data-code': 'HEALTH_RECONFIRM' },
      pending.map((x) => h('p', { class: 'finding', 'data-finding': x.code }, x.message)),
      h('p', { class: 'small muted' }, 'Erst danach kann die KI einen Ernährungsplan erstellen. Es wird nichts automatisch geändert.'),
      h('button', { class: 'btn primary block', onclick: () => { close(); F.runQuestionnaire(); } }, 'Angaben aktualisieren'),
      h('button', { class: 'btn ghost block', onclick: close }, 'Später')));
  }
  const allergyHint = hc.findings.find((x) => x.code === 'ALLERGY_UNCLEAR');
  const steps = [confirmProfile, check, allergy, () => choice('Wie isst du?', DIETS, 'diet'), () => choice('Wie viele Mahlzeiten am Tag?', MEALCOUNT, 'meals'), () => choice('Wie viel Zeit fürs Kochen?', EFFORTS, 'effort'), extra];
  let i = 0;
  // true, wenn der Wunschtext eine Allergie erwähnt hat: zurück zur Allergiefrage, danach direkt wieder zum Wunschtext.
  let fromWish = false;
  const next = () => (i < steps.length ? steps[i++]() : generate(a, prof, calc));
  // Zähler nur über die sichtbaren Schritte (die Prüfung „check“ zeigt keine Frage).
  const shown = () => steps.filter((x) => x !== check);
  const header = (title, hint) => h('div', { class: 'stack' }, h('div', { class: 'small muted' }, `Schritt ${shown().indexOf(steps[i - 1]) + 1} von ${shown().length}`), h('h2', {}, title), hint ? h('p', { class: 'small muted' }, hint) : null);
  function confirmProfile() {
    const flags = NR.SAFETY_FLAGS.filter((k) => prof.safety[k] === true).map((k) => NR.SAFETY_LABELS[k]);
    const lastBw = state.bodyweight[state.bodyweight.length - 1];
    const bwHint = lastBw && prof.weight != null && Math.abs(lastBw.kg - prof.weight) >= 1 ? `Zuletzt eingetragenes Gewicht: ${String(lastBw.kg).replace('.', ',')} kg. Wenn sich etwas geändert hat, bitte „Ändern“.` : null;
    openSheet('Ernährungsplan mit KI', (close) => h('div', { class: 'stack' }, header('Stimmen deine Angaben noch?', 'Der Plan richtet sich nach deinem Bedarf. Bitte kurz bestätigen.'),
      h('div', { class: 'card inner stack' },
        h('div', { class: 'small' }, `Besonderheiten: ${flags.length ? flags.join(', ') : 'keine'}`),
        h('div', { class: 'small' }, `Alter ${prof.age ?? '–'} · ${prof.height ?? '–'} cm · ${prof.weight != null ? String(prof.weight).replace('.', ',') : '–'} kg`),
        h('div', { class: 'small' }, `Ziel: ${GOAL_LABEL[prof.goal] || '–'}`)),
      bwHint ? h('p', { class: 'small warn' }, bwHint) : null,
      h('button', { class: 'btn primary block', onclick: () => { a.confirmed = true; close(); next(); } }, 'Ja, stimmt'),
      h('button', { class: 'btn block', onclick: () => { close(); F.runQuestionnaire(); } }, 'Ändern')));
  }
  function check() {
    const r = NR.assessNutrition(F.profileOf(prof), { ...F.safetyOf(prof.safety), confirmed: a.confirmed });
    if (r.ok) { calc = r.targets; return next(); }
    openSheet('Kein automatischer Ernährungsplan', (close) => h('div', { class: 'stack', 'data-code': r.code },
      r.reasons.map((x) => h('p', {}, x.message)),
      h('p', { class: 'small muted' }, 'AZM erstellt dafür keinen KI-Ernährungsplan. Eigene Tagesziele kannst du weiter eintragen und dein Essen wie gewohnt erfassen.'),
      h('button', { class: 'btn block', onclick: () => { close(); F.runQuestionnaire(); } }, 'Bedarf neu berechnen')));
  }
  function allergy() {
    openSheet('Ernährungsplan mit KI', (close) => h('div', { class: 'stack' },
      header('Hast du eine Lebensmittelallergie?', 'Zum Beispiel gegen Nüsse, Erdnüsse, Ei, Fisch oder Sellerie. Unverträglichkeiten (z. B. Laktose), Abneigungen und Lieblingsessen kannst du später als Wunsch eintragen.'),
      fromWish ? h('p', { class: 'small warn', 'data-code': 'ALLERGY_IN_WISH' }, 'In deinem Wunschtext steht etwas zu einer Allergie. Der Text wurde deshalb nicht übernommen. Bitte beantworte diese Frage.') : null,
      !fromWish && allergyHint ? h('p', { class: 'small warn', 'data-finding': 'ALLERGY_UNCLEAR' }, `In deinen früheren Wünschen steht: „${String(saved.extra || '').slice(0, 200)}“. Ist das eine Lebensmittelallergie?`) : null,
      h('button', { class: 'btn block left choice', 'data-v': 'yes', onclick: () => { a.foodAllergy = true; close(); allergyBlocked(); } }, 'Ja, ich habe eine Lebensmittelallergie'),
      h('button', { class: 'btn block left choice', 'data-v': 'no', onclick: () => { a.foodAllergy = false; close(); if (fromWish) i = steps.indexOf(extra); next(); } },
        h('span', { class: 'grow' }, h('div', {}, 'Nein'), h('div', { class: 'small muted' }, 'Höchstens Unverträglichkeiten oder Abneigungen')))));
  }
  function allergyBlocked() {
    // Angabe merken (nicht die Allergie selbst), damit sie nicht verloren geht. Kein KI-Aufruf.
    state.mealPlanAnswers = { ...(state.mealPlanAnswers || {}), foodAllergy: true, foodAllergyAt: Date.now() }; save({ silent: true });
    openSheet('Vorerst kein KI-Ernährungsplan', (close) => h('div', { class: 'stack', 'data-code': 'FOOD_ALLERGY' },
      h('p', {}, 'AZM kann Zutaten noch nicht zuverlässig auf Allergene prüfen. Deshalb erstellt die KI bei Lebensmittelallergien vorerst keinen Ernährungsplan.'),
      h('p', { class: 'small muted' }, 'Du kannst einen Plan selbst zusammenstellen und dein Essen wie gewohnt erfassen. Prüfe Zutaten bitte immer selbst.'),
      h('button', { class: 'btn block', onclick: close }, 'Verstanden')));
  }
  function choice(title, opts, key, hint) {
    openSheet('Ernährungsplan mit KI', (close) => h('div', { class: 'stack' }, header(title, hint),
      opts.map(([v, label, sub]) => h('button', { class: `btn block left choice ${a[key] === v ? 'sel' : ''}`, onclick: () => { a[key] = v; close(); next(); } },
        h('span', { class: 'grow' }, h('div', {}, label), sub ? h('div', { class: 'small muted' }, sub) : null)))));
  }
  function extra() {
    const own = !!n.targets && n.targets.source === 'manual';
    const dayT = mealDayTarget();
    openSheet('Ernährungsplan mit KI', (close) => {
      const ta = h('textarea', { class: 'text-input', rows: 3, maxlength: 600, placeholder: 'z. B. keine Pilze, Laktoseintoleranz, mag gern Reis und Hähnchen' }, a.extra || '');
      return h('div', { class: 'stack' }, header('Abneigungen, Unverträglichkeiten, Lieblingsessen?', 'Optional. Der Plan wird nicht auf Allergene oder Unverträglichkeiten geprüft.'),
        fromWish ? h('p', { class: 'small muted', 'data-code': 'WISH_DISCARDED' }, 'Dein vorheriger Text wurde nicht übernommen. Allergien werden nur über die Allergiefrage erfasst.') : null, ta,
        // Ein Tagesziel: Der KI-Plan nutzt dasselbe Tagesziel wie der Essen-Tab (mealDayTarget → dayTarget; der Server
        // prüft es auf Plausibilität). Ohne berechnetes Tagesziel schätzt der Server mit derselben Formel wie die Engine.
        dayT
          ? h('p', { class: 'small muted', 'data-code': 'MEAL_DAY_TARGET' }, `Der Plan richtet sich nach deinem Tagesziel: ${dayT.kcal.toLocaleString('de-DE')} kcal (wie im Essen-Tab). Alle Werte sind geschätzt.`)
          : h('p', { class: 'small muted', 'data-code': 'MEAL_SERVER_TARGET' }, 'Der Plan richtet sich nach deinem geschätzten Bedarf aus deinen Angaben.'),
        own ? h('p', { class: 'small warn' }, 'Der KI-Plan nutzt den aus deinen Angaben geschätzten Bedarf, nicht deine eigenen Tagesziele.') : null,
        h('button', { class: 'btn primary block big', onclick: () => {
          const text = ta.value.trim();
          // Allergien sind keine gewöhnlichen Wünsche und gehen nicht als Freitext an die KI.
          // Kein Umformulieren-Hinweis: Text verwerfen und die ausdrückliche Allergiefrage erneut stellen (Sperre bleibt bestehen).
          if (NR.mentionsAllergy(text)) { a.extra = ''; a.foodAllergy = null; fromWish = true; close(); i = steps.indexOf(allergy); return next(); }
          a.extra = text; close(); next();
        } }, '✨ Plan erstellen'));
    });
  }
  next();
}

async function generate(a, prof, calc) {
  const { confirmed, ...keep } = a; // Bestätigung gilt nur für diesen Durchgang
  // Frühere Antworten (z. B. die alte Schlauchmagen-Angabe) bleiben erhalten, nur die neuen Antworten werden ergänzt.
  state.mealPlanAnswers = { ...(state.mealPlanAnswers || {}), ...keep, foodAllergyAt: Date.now() }; save({ silent: true });
  // P0.1d: unmittelbar vor dem Aufruf erneut prüfen (Lage kann sich während des Fragebogens geändert haben).
  if (nutritionBlocked('meal_plan')) return;
  let chk = null;
  if (NUTRITION_CHECK_TRANSMIT) {
    const r = await askNutritionCheck('meal_plan');
    if (!r.ok) return;
    chk = r.check;
    if (nutritionBlocked('meal_plan')) return;
  }
  const g = guards.begin('meal_plan');
  if (!g) return toast('Ein Ernährungsplan wird schon erstellt, oder die Sicherheitslage ist gerade nicht lesbar.');
  openSheet('KI erstellt deinen Ernährungsplan …', h('div', { class: 'stack center' }, h('div', { class: 'spinner' }),
    h('p', { class: 'muted small' }, 'Das dauert meist 1 bis 2 Minuten. Lass die App dabei offen.')));
  try {
    const { data, error } = await C.client.functions.invoke('generate-plan', { body: NC.attachCheck(buildMealRequest(a, prof, calc), chk, NUTRITION_CHECK_TRANSMIT) });
    if (discarded(g)) return;
    if (error) {
      let msg = 'Die KI ist gerade nicht erreichbar.';
      let jb = null;
      try {
        const j = await error.context.json();
        jb = j;
        if (j.error) msg = j.error;
        if (j.details && j.details.length && j.code !== 'CLIENT_OUTDATED') msg += ` ${j.details[0].message}`;
      } catch (e) { /* ignorieren */ }
      if (jb && jb.safety && jb.safety.blocked === true) { closeSheet(); SG.showServerNutritionBlock(jb, msg); return; }
      throw new Error(msg);
    }
    if (!data || !Array.isArray(data.days)) throw new Error('Die KI hat keinen brauchbaren Plan geliefert. Bitte nochmal versuchen.');
    const p = emptyPlan(String(data.name || 'KI-Ernährungsplan'));
    p.summary = String(data.summary || '');
    const dt = data.dayTarget;
    if (dt && typeof dt === 'object' && typeof dt.kcal === 'number') p.dayTarget = { kcal: dt.kcal, protein: dt.protein, carbs: dt.carbs, fat: dt.fat, source: dt.source === 'app' ? 'app' : 'server' };
    for (const d of data.days) {
      const i = S.WEEKDAYS.indexOf(d.weekday);
      if (i < 0) continue;
      p.days[i].meals = (d.meals || []).map((m) => ({ id: S.uid(), meal: MEAL_ORDER.includes(m.meal) ? m.meal : 'snack', title: String(m.title || 'Mahlzeit'), prep: String(m.prep || ''), items: (m.items || []).filter((x) => x && x.name) }));
    }
    if (!p.days.some((d) => d.meals.length)) throw new Error('Die KI hat keinen brauchbaren Plan geliefert. Bitte nochmal versuchen.');
    if (nutritionBlocked('meal_plan')) return;
    closeSheet();
    const before = state.mealPlan;
    // P0.2: auch ein später bestätigter Dialog prüft Kontext, Safety-Lage und den zu ersetzenden Plan erneut.
    const apply = () => {
      if (discarded(g) || nutritionBlocked('meal_plan')) return;
      if (state.mealPlan !== before) return toast('Dein Ernährungsplan hat sich inzwischen geändert. Der neue Plan wurde nicht übernommen.');
      state.mealPlan = p; selDay = S.weekdayIndex(); tab = 'week'; save(); location.hash = '#/mealplan'; rerender(); toast('Ernährungsplan erstellt');
    };
    if (state.mealPlan && state.mealPlan.days.some((d) => d.meals.length)) confirmSheet('Plan ersetzen?', 'Dein bisheriger Ernährungsplan wird durch den neuen ersetzt.', 'Ersetzen', apply);
    else apply();
  } catch (e) {
    closeSheet();
    openSheet('Hat nicht geklappt', h('p', {}, e.message || 'Fehler beim Erstellen'));
  } finally { g.end(); }
}

// Für Tests (P0.2): Ernährungsplan und Rezept direkt anfordern (gleicher Ablauf wie aus Assistent bzw. Gericht).
export const _generate = (/** @type {any} */ a, /** @type {any} */ prof, /** @type {any} */ calc) => generate(a, prof, calc);
export const _loadRecipe = (/** @type {any} */ m, /** @type {number} */ di, /** @type {boolean} */ force) => loadRecipe(m, di, force);

// Für Tests
export const _applyData = (data) => { const p = emptyPlan(data.name); p.summary = data.summary || ''; if (data.sleeve) p.sleeve = data.sleeve; for (const d of data.days) { const i = S.WEEKDAYS.indexOf(d.weekday); if (i >= 0) p.days[i].meals = d.meals.map((m) => ({ id: S.uid(), ...m })); } state.mealPlan = p; save(); };
