// Kleine UI-Helfer ohne Framework.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const fmtKg = (w) => (w == null ? '–' : String(w).replace('.', ','));
export const fmtDate = (t, opts = { day: '2-digit', month: '2-digit' }) => new Date(t).toLocaleDateString('de-DE', opts);
export const fmtWeekday = (t) => new Date(t).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
export const parseNum = (s) => {
  const n = parseFloat(String(s).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

// ---------- Bottom-Sheet ----------
const sheetEl = () => document.getElementById('sheet');

export function openSheet(title, body, { onClose } = {}) {
  const el = sheetEl();
  el.innerHTML = '';
  const close = () => {
    el.hidden = true;
    el.innerHTML = '';
    onClose && onClose();
  };
  // Release 2.0: Sheet als modaler Dialog auszeichnen (VoiceOver liest Titel vor); keine Verhaltensänderung.
  el.append(
    h('div', { class: 'sheet-bg', onclick: close }),
    h('div', { class: 'sheet-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'sheet-title' },
      h('div', { class: 'sheet-head' }, h('h3', { id: 'sheet-title' }, title), h('button', { class: 'btn ghost', onclick: close }, 'Schließen')),
      typeof body === 'function' ? body(close) : body)
  );
  el.hidden = false;
  return close;
}

export function closeSheet() {
  const el = sheetEl();
  el.hidden = true;
  el.innerHTML = '';
}

/** Zahlen-Eingabe per Sheet (Ziffernblock des iPhones). */
export function askNumber(title, value, onOk, { decimals = true, unit = '' } = {}) {
  openSheet(title, (close) => {
    const input = h('input', {
      class: 'big-input', type: 'text', inputmode: decimals ? 'decimal' : 'numeric',
      value: value == null ? '' : String(value).replace('.', ','),
    });
    setTimeout(() => { input.focus(); input.select(); }, 50);
    const ok = () => { const v = parseNum(input.value); close(); onOk(v); }; // erst schließen: onOk darf das nächste Sheet öffnen (Gewicht → Wdh → RIR)
    input.addEventListener('keydown', (e) => e.key === 'Enter' && ok());
    return h('div', { class: 'stack' }, h('div', { class: 'row' }, input, unit && h('span', { class: 'unit' }, unit)),
      h('button', { class: 'btn primary block', onclick: ok }, 'Übernehmen'));
  });
}

/**
 * Texteingabe im Sheet. Beta (E-P8): type (z. B. 'password'), okLabel, autocomplete, hint (Text über dem Feld); bei
 * type 'password' wird der Wert nicht getrimmt. Schriftgröße der .text-input ≥ 16 px (kein Zoom auf dem iPhone).
 */
export function askText(title, value, onOk, { placeholder = '', multiline = false, type = 'text', okLabel = 'Speichern', autocomplete = '', hint = '' } = {}) {
  openSheet(title, (close) => {
    const input = multiline
      ? h('textarea', { class: 'text-input', rows: 3, placeholder }, value || '')
      : h('input', { class: 'text-input', type, value: value || '', placeholder, ...(autocomplete ? { autocomplete } : {}) });
    setTimeout(() => input.focus(), 50);
    const ok = () => { onOk(type === 'password' ? input.value : input.value.trim()); close(); };
    if (!multiline) input.addEventListener('keydown', (e) => e.key === 'Enter' && ok());
    return h('div', { class: 'stack' }, hint ? h('p', { class: 'small muted' }, hint) : null, input, h('button', { class: 'btn primary block', onclick: ok }, okLabel));
  });
}

export function confirmSheet(title, text, okLabel, onOk, danger = false) {
  openSheet(title, (close) => h('div', { class: 'stack' }, h('p', {}, text),
    h('button', { class: `btn ${danger ? 'danger' : 'primary'} block`, onclick: () => { close(); onOk(); } }, okLabel)));
}

/**
 * Release 2.0: Doppelte Absendung verhindern. Solange die (asynchrone) Aktion läuft, ist der angetippte Knopf
 * deaktiviert und weitere Aufrufe werden ignoriert; danach wird er wieder freigegeben (falls noch im Dokument).
 * @template {any[]} A @param {(...a: A) => any} fn @returns {(...a: A) => Promise<any>}
 */
export function guarded(fn) {
  let running = false;
  return async (...a) => {
    if (running) return undefined;
    running = true;
    const ev = /** @type {any} */ (a[0]);
    const btn = ev && ev.currentTarget && 'disabled' in ev.currentTarget ? ev.currentTarget : null;
    if (btn) btn.disabled = true;
    try { return await fn(...a); } finally { running = false; if (btn) btn.disabled = false; }
  };
}

// ---------- Hinweis ----------
export function toast(msg) {
  const t = h('div', { class: 'toast' }, msg);
  document.body.append(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 2200);
}

// ---------- Signal am Ende der Pause ----------
let audioCtx;
export function unlockAudio() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    // iOS meldet nach Anruf/Sperren „interrupted“ statt „suspended“.
    if (audioCtx.state !== 'running') { const p = audioCtx.resume(); if (p && p.catch) p.catch(() => {}); }
  } catch (e) { /* ignorieren */ }
}
export function signal() {
  if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
  try {
    unlockAudio();
    const t0 = audioCtx.currentTime;
    [0, 0.25, 0.5].forEach((d) => {
      const o = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, t0 + d);
      g.gain.exponentialRampToValueAtTime(0.4, t0 + d + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.18);
      o.connect(g).connect(audioCtx.destination);
      o.start(t0 + d);
      o.stop(t0 + d + 0.2);
    });
  } catch (e) { /* ignorieren */ }
}

// Kurzer Countdown-Ton (5 … 1)
export function tick(last = false) {
  try {
    unlockAudio();
    const t0 = audioCtx.currentTime;
    const o = audioCtx.createOscillator(); const g = audioCtx.createGain();
    o.type = 'sine'; o.frequency.value = last ? 1320 : 990;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.35, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
    o.connect(g).connect(audioCtx.destination); o.start(t0); o.stop(t0 + 0.14);
  } catch (e) { /* ignorieren */ }
}

// Ringglocke wie beim Boxkampf: drei schnelle metallische Schläge. Fürs Boxtraining: strikes (1 = Rundenstart) und loud
// (mehr Anteile um 2–5 kHz und stärkere Verdichtung, damit man sie neben dem Sandsack hört).
export function boxingBell({ strikes = 3, loud = false } = {}) {
  if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 400]);
  try {
    unlockAudio();
    const t0 = audioCtx.currentTime + 0.02;
    const master = audioCtx.createGain(); master.gain.value = loud ? 1.2 : 0.55;
    const comp = audioCtx.createDynamicsCompressor ? audioCtx.createDynamicsCompressor() : null;
    if (loud) {
      // Höhen anheben (Ohr am empfindlichsten) und weich begrenzen: deutlich lauter, ohne über Vollaussteuerung zu gehen.
      const hs = audioCtx.createBiquadFilter(); hs.type = 'highshelf'; hs.frequency.value = 1800; hs.gain.value = 6;
      const lim = audioCtx.createWaveShaper(); lim.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * 3) * 0.74); lim.oversample = '2x';
      master.connect(hs).connect(lim).connect(audioCtx.destination);
    } else if (comp) master.connect(comp).connect(audioCtx.destination); else master.connect(audioCtx.destination);
    const base = 740;
    const partials = [[1, 1, 2.2], [2.32, 0.55, 1.6], [4.25, 0.35, 1.1], [5.4, 0.25, 0.8], [6.8, 0.15, 0.5], [0.5, 0.2, 1.8]];
    [0, 0.32, 0.64].slice(0, strikes).forEach((d, k) => {
      const ts = t0 + d;
      const len = k === strikes - 1 ? 1 : 0.6; // letzter Schlag klingt länger nach
      for (const [ratio, amp, dec] of partials) {
        const o = audioCtx.createOscillator(); const g = audioCtx.createGain();
        o.type = loud ? 'triangle' : 'sine'; o.frequency.value = base * ratio * (1 + (Math.random() - 0.5) * 0.004);
        g.gain.setValueAtTime(0.0001, ts);
        g.gain.exponentialRampToValueAtTime(amp, ts + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, ts + dec * len * 1.3);
        o.connect(g).connect(master); o.start(ts); o.stop(ts + dec * len * 1.3 + 0.05);
      }
      // Anschlag (kurzes Rauschen)
      const n = audioCtx.createBuffer(1, Math.floor(audioCtx.sampleRate * 0.03), audioCtx.sampleRate);
      const ch = n.getChannelData(0); for (let i = 0; i < ch.length; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / ch.length);
      const src = audioCtx.createBufferSource(); src.buffer = n;
      const hp = audioCtx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 2500;
      const ng = audioCtx.createGain(); ng.gain.value = 0.35;
      src.connect(hp).connect(ng).connect(master); src.start(ts);
    });
  } catch (e) { /* ignorieren */ }
}

/** Doppelter Holzschlag: noch 10 Sekunden in der Runde. */
export function clapper() {
  try {
    unlockAudio();
    const t0 = audioCtx.currentTime + 0.01;
    [0, 0.18].forEach((d) => {
      const o = audioCtx.createOscillator(); const g = audioCtx.createGain();
      o.type = 'square'; o.frequency.setValueAtTime(1900, t0 + d); o.frequency.exponentialRampToValueAtTime(1100, t0 + d + 0.07);
      g.gain.setValueAtTime(0.0001, t0 + d);
      g.gain.exponentialRampToValueAtTime(0.7, t0 + d + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + d + 0.09);
      o.connect(g).connect(audioCtx.destination); o.start(t0 + d); o.stop(t0 + d + 0.1);
    });
  } catch (e) { /* ignorieren */ }
}
/** Safari: 'playback' lässt Töne auch bei Stummschalter durch (hält dafür Musik anderer Apps an); 'auto' = Standard. */
export function audioMode(type) { try { const a = /** @type {any} */ (navigator).audioSession; if (a) a.type = type; } catch (e) { /* nicht unterstützt */ } }
/** Ansage auf Deutsch (Gerätestimme); neue Ansage ersetzt die alte. Leerer Text beim Antippen schaltet iOS die Stimme frei. */
export function say(text) {
  try {
    const sy = window.speechSynthesis; if (!sy) return;
    sy.cancel();
    if (text === null) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'de-DE'; u.rate = 1.1; u.volume = text ? 1 : 0;
    const v = sy.getVoices().find((x) => /^de/i.test(x.lang)); if (v) u.voice = v;
    sy.speak(u);
  } catch (e) { /* nicht unterstützt */ }
}

// ---------- Bildschirm anlassen ----------
let wakeLock = null;
export async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    } else if (!on && wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch (e) { /* nicht unterstützt */ }
}

// ---------- Fortschrittsring ----------
const ringPrev = {};
export function ring(frac, { color = 'url(#ringGrad)', label = '', value = '', onclick = null, c1 = '#ff8a3d', c2 = '#f43f5e' } = {}) {
  const r = 30, C = 2 * Math.PI * r;
  const f = Math.max(0, Math.min(1, frac || 0));
  const id = `r${Math.random().toString(36).slice(2, 7)}`;
  const wrap = h(onclick ? 'button' : 'div', { class: 'ring-item', onclick });
  const box = h('div', { class: 'ring' });
  box.innerHTML = `<svg viewBox="0 0 70 70"><defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient></defs>`
    + `<circle class="trk" cx="35" cy="35" r="${r}"/><circle class="prg" cx="35" cy="35" r="${r}" stroke="url(#${id})" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - (ringPrev[label] ?? 0))}"/></svg>`;
  box.append(h('div', { class: 'ring-val' }, value));
  wrap.append(box, h('div', { class: 'small' }, label));
  const prg = box.querySelector('.prg');
  ringPrev[label] = f;
  requestAnimationFrame(() => requestAnimationFrame(() => { prg.style.strokeDashoffset = String(C * (1 - f)); }));
  return wrap;
}

// ---------- Konfetti ----------
export function confetti(n = 70) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['#6e4e37', '#c9a27a', '#ff7a2f', '#e7e3de', '#8a6448', '#4f7a45'];
  const box = h('div', { class: 'confetti' });
  for (let i = 0; i < n; i++) {
    const el = h('i', { style: `left:${Math.random() * 100}%;background:${colors[i % colors.length]};--x:${(Math.random() - 0.5) * 160}px;--r:${(Math.random() - 0.5) * 1080}deg;--d:${1.4 + Math.random() * 1.4}s;animation-delay:${Math.random() * 0.35}s` });
    box.append(el);
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 3500);
}

// ---------- Mini-Liniendiagramm (SVG) ----------
export function lineChart(points, { unit = 'kg', height = 160 } = {}) {
  // points: [{x: timestamp, y: number}], älteste zuerst
  const W = 340, H = height, P = { l: 36, r: 10, t: 12, b: 22 };
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'chart');
  if (points.length < 2) {
    const t = document.createElementNS(svgNS, 'text');
    t.setAttribute('x', W / 2); t.setAttribute('y', H / 2); t.setAttribute('text-anchor', 'middle');
    t.setAttribute('class', 'chart-empty');
    t.textContent = 'Kurve ab 2 Einheiten';
    svg.append(t);
    return svg;
  }
  const ys = points.map((p) => p.y);
  let min = Math.min(...ys), max = Math.max(...ys);
  if (min === max) { min -= 1; max += 1; }
  const pad = (max - min) * 0.1; min -= pad; max += pad;
  const x0 = points[0].x, x1 = points[points.length - 1].x || x0 + 1;
  const X = (x) => P.l + ((x - x0) / Math.max(1, x1 - x0)) * (W - P.l - P.r);
  const Y = (y) => P.t + (1 - (y - min) / (max - min)) * (H - P.t - P.b);
  const add = (tag, attrs, text) => {
    const el = document.createElementNS(svgNS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    if (text != null) el.textContent = text;
    svg.append(el);
    return el;
  };
  for (const v of [min + pad, (min + max) / 2, max - pad]) {
    add('line', { x1: P.l, x2: W - P.r, y1: Y(v), y2: Y(v), class: 'grid' });
    add('text', { x: P.l - 6, y: Y(v) + 4, 'text-anchor': 'end', class: 'axis' }, fmtKg(Math.round(v * 10) / 10));
  }
  add('text', { x: P.l, y: H - 6, class: 'axis' }, fmtDate(x0));
  add('text', { x: W - P.r, y: H - 6, 'text-anchor': 'end', class: 'axis' }, fmtDate(x1));
  const gid = `g${Math.random().toString(36).slice(2, 7)}`;
  const defs = document.createElementNS(svgNS, 'defs');
  defs.innerHTML = `<linearGradient id="${gid}l" x1="0" x2="1"><stop offset="0" style="stop-color:var(--hero1)"/><stop offset="1" style="stop-color:var(--hero2)"/></linearGradient>`
    + `<linearGradient id="${gid}f" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style="stop-color:var(--hero1);stop-opacity:.3"/><stop offset="1" style="stop-color:var(--hero1);stop-opacity:0"/></linearGradient>`;
  svg.append(defs);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
  add('path', { d: `${line} L${X(points[points.length - 1].x).toFixed(1)},${H - P.b} L${X(points[0].x).toFixed(1)},${H - P.b} Z`, class: 'area', style: `fill:url(#${gid}f)` });
  add('path', { d: line, class: 'line', style: `stroke:url(#${gid}l)` });
  points.forEach((p) => add('circle', { cx: X(p.x), cy: Y(p.y), r: 3.5, class: 'dot' }).append(
    Object.assign(document.createElementNS(svgNS, 'title'), { textContent: `${fmtDate(p.x)}: ${fmtKg(p.y)} ${unit}` })));
  return svg;
}
