// Barcode scannen (EAN/UPC) mit der Kamera. ZXing (Apache-2.0) wird erst bei Bedarf geladen.
import { h, openSheet, toast } from './ui.js';

let loading = null;
function loadZXing() {
  if (window.ZXing) return Promise.resolve(window.ZXing);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'js/vendor/zxing.min.js';
      s.onload = () => resolve(window.ZXing);
      s.onerror = () => { loading = null; reject(new Error('Scanner konnte nicht geladen werden (Internet?).')); };
      document.head.append(s);
    });
  }
  return loading;
}

function makeReader(Z) {
  const hints = new Map();
  hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A, Z.BarcodeFormat.UPC_E]);
  hints.set(Z.DecodeHintType.TRY_HARDER, true);
  return new Z.BrowserMultiFormatReader(hints, 300);
}

const validCode = (c) => /^\d{8,14}$/.test(String(c || '').trim());

/** Öffnet den Scanner. onCode(code) wird mit dem erkannten Barcode aufgerufen. */
export async function scan(onCode) {
  let reader = null;
  let done = false;
  const finish = (code, close) => {
    if (done) return;
    done = true;
    try { reader && reader.reset(); } catch (e) { /* ignorieren */ }
    if (navigator.vibrate) navigator.vibrate(60);
    close();
    onCode(String(code).trim());
  };
  const video = h('video', { class: 'scan-video', playsinline: '', muted: '', autoplay: '' });
  video.setAttribute('playsinline', ''); video.muted = true;
  const status = h('p', { class: 'small muted center' }, 'Kamera startet …');
  const close = openSheet('Barcode scannen', (close) => {
    const photoBtn = h('button', { class: 'btn block', onclick: () => fromPhoto(close) }, '📷 Stattdessen Foto vom Barcode');
    const manual = h('button', { class: 'btn ghost block', onclick: () => {
      const inp = h('input', { class: 'text-input', type: 'text', inputmode: 'numeric', placeholder: 'Nummer unter dem Barcode' });
      manual.replaceWith(h('div', { class: 'row', style: 'gap:8px' }, inp, h('button', { class: 'btn primary', onclick: () => { if (!validCode(inp.value)) return toast('Bitte 8 bis 14 Ziffern eingeben'); finish(inp.value, close); } }, 'OK')));
      setTimeout(() => inp.focus(), 50);
    } }, '⌨️ Nummer eintippen');
    return h('div', { class: 'stack' }, h('div', { class: 'scan-box' }, video, h('div', { class: 'scan-line' })), status, photoBtn, manual);
  }, { onClose: () => { done = true; try { reader && reader.reset(); } catch (e) { /* ignorieren */ } } });

  async function fromPhoto(closeFn) {
    const input = h('input', { type: 'file', accept: 'image/*', capture: 'environment' });
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      status.textContent = 'Lese Barcode …';
      try {
        const Z = await loadZXing();
        const r = makeReader(Z);
        const url = URL.createObjectURL(file);
        const res = await r.decodeFromImageUrl(url);
        URL.revokeObjectURL(url);
        finish(res.getText(), closeFn);
      } catch (e) {
        status.textContent = 'Kein Barcode erkannt. Nah ran, gerade halten, ohne Spiegelung, oder Nummer eintippen.';
      }
    });
    input.click();
  }

  try {
    const Z = await loadZXing();
    if (done) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error('Kamera nicht verfügbar');
    reader = makeReader(Z);
    await reader.decodeFromConstraints({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } } }, video, (res) => {
      if (res && validCode(res.getText())) finish(res.getText(), close);
    });
    status.textContent = 'Halte den Barcode in den Rahmen.';
  } catch (e) {
    status.textContent = e && e.name === 'NotAllowedError'
      ? 'Kein Kamerazugriff. Erlaube ihn in den iPhone-Einstellungen oder nimm ein Foto.'
      : `Live-Kamera geht hier nicht (${(e && e.message) || 'Fehler'}). Nimm ein Foto vom Barcode oder tippe die Nummer ein.`;
  }
}
