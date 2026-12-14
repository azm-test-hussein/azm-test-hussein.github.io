// Fortschrittsfotos: ein Foto pro Monat, privat im Supabase-Speicher.
import * as C from './cloud.js';
import { h, openSheet, closeSheet, toast, confirmSheet } from './ui.js';

const BUCKET = 'progress-photos';
let rerender = () => {};
export const setRerender = (fn) => (rerender = fn);

let cache = null; // [{ month: 'YYYY-MM', url }]
let loading = false;
let error = null;

const monthKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const monthLabel = (m) => new Date(m + '-15T12:00').toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });

async function load(force = false) {
  if (!C.user || loading || (cache && !force)) return;
  loading = true;
  try {
    const { data, error: e } = await C.client.storage.from(BUCKET).list(C.user.id, { limit: 200, sortBy: { column: 'name', order: 'asc' } });
    if (e) throw e;
    const files = (data || []).filter((f) => /^\d{4}-\d{2}\.jpg$/.test(f.name));
    const paths = files.map((f) => `${C.user.id}/${f.name}`);
    let urls = [];
    if (paths.length) {
      const { data: signed, error: e2 } = await C.client.storage.from(BUCKET).createSignedUrls(paths, 3600);
      if (e2) throw e2;
      urls = signed;
    }
    cache = files.map((f, i) => ({ month: f.name.slice(0, 7), url: `${urls[i].signedUrl}&v=${encodeURIComponent(f.updated_at || '')}` }));
    error = null;
  } catch (e) {
    error = /not found|bucket/i.test(e.message || '') ? 'Der Foto-Speicher ist noch nicht eingerichtet.' : 'Fotos konnten nicht geladen werden.';
  } finally {
    loading = false;
    rerender();
  }
}

export function photosCard() {
  const card = h('div', { class: 'card stack' }, h('h2', {}, 'Fortschrittsfotos'));
  if (!C.user) return card.append(h('p', { class: 'muted small' }, 'Melde dich an, um Fotos zu speichern.')), card;
  if (!navigator.onLine && !cache) return card.append(h('p', { class: 'muted small' }, 'Fotos sind nur mit Internet verfügbar.')), card;
  if (!cache) { load(); card.append(h('p', { class: 'muted small' }, error || 'Lade …')); return card; }
  const current = monthKey();
  const hasCurrent = cache.some((p) => p.month === current);
  card.append(h('p', { class: 'small muted' }, 'Ein Foto pro Monat, am besten immer gleich: gleicher Ort, gleiches Licht, gleiche Pose. Nur du siehst deine Fotos.'));
  card.append(h('button', { class: `btn block ${hasCurrent ? '' : 'primary'}`, onclick: () => upload(current) },
    hasCurrent ? `📷 Foto für ${monthLabel(current)} ersetzen` : `📷 Foto für ${monthLabel(current)} hinzufügen`));
  if (cache.length) {
    card.append(h('div', { class: 'photo-grid' }, [...cache].reverse().map((p) =>
      h('button', { class: 'photo', onclick: () => viewPhoto(p) }, h('img', { src: p.url, alt: monthLabel(p.month), loading: 'lazy' }), h('span', {}, monthLabel(p.month))))));
    if (cache.length >= 2) card.append(h('button', { class: 'btn block', onclick: () => compare(cache[0].month, cache[cache.length - 1].month) }, '⇆ Vergleichen'));
  }
  if (error) card.append(h('p', { class: 'small error' }, error));
  return card;
}

function upload(month) {
  const input = h('input', { type: 'file', accept: 'image/*' });
  input.addEventListener('change', async () => {
    const file = input.files[0];
    if (!file) return;
    openSheet('Foto wird hochgeladen …', h('div', { class: 'stack center' }, h('div', { class: 'spinner' })));
    try {
      const blob = await shrink(file, 1280, 0.82);
      const { error: e } = await C.client.storage.from(BUCKET).upload(`${C.user.id}/${month}.jpg`, blob, { upsert: true, contentType: 'image/jpeg' });
      if (e) throw e;
      closeSheet();
      toast('Foto gespeichert');
      cache = null;
      load(true);
    } catch (e) {
      closeSheet();
      toast(/bucket|not found/i.test(e.message || '') ? 'Der Foto-Speicher ist noch nicht eingerichtet.' : 'Hochladen fehlgeschlagen');
    }
  });
  input.click();
}

function viewPhoto(p) {
  openSheet(monthLabel(p.month), (close) => h('div', { class: 'stack' },
    h('img', { class: 'photo-full', src: p.url, alt: '' }),
    h('div', { class: 'row gap' },
      h('button', { class: 'btn grow', onclick: () => { close(); upload(p.month); } }, 'Ersetzen'),
      h('button', { class: 'btn danger grow', onclick: () => { close(); confirmSheet('Foto löschen?', monthLabel(p.month), 'Löschen', async () => {
        const { error: e } = await C.client.storage.from(BUCKET).remove([`${C.user.id}/${p.month}.jpg`]);
        if (e) return toast('Löschen fehlgeschlagen');
        cache = cache.filter((x) => x !== p); rerender();
      }, true); } }, 'Löschen'))));
}

function compare(a, b) {
  const pick = (val, onChange) => h('select', { class: 'text-input', onchange: (e) => onChange(e.target.value) },
    cache.map((p) => h('option', { value: p.month, selected: p.month === val }, monthLabel(p.month))));
  const draw = (wrap) => {
    const pa = cache.find((p) => p.month === a), pb = cache.find((p) => p.month === b);
    wrap.replaceChildren(
      h('div', { class: 'compare' },
        h('div', { class: 'stack' }, pick(a, (v) => { a = v; draw(wrap); }), h('img', { src: pa.url, alt: '' })),
        h('div', { class: 'stack' }, pick(b, (v) => { b = v; draw(wrap); }), h('img', { src: pb.url, alt: '' }))));
  };
  openSheet('Vergleich', () => { const wrap = h('div', {}); draw(wrap); return wrap; });
}

function shrink(file, max, quality) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s);
      c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('Bild'))), 'image/jpeg', quality);
    };
    img.onerror = reject;
    img.src = url;
  });
}
