// Pole skanowania: czytnik kodów USB/Bluetooth (działa jak klawiatura + Enter), wpisanie ręczne lub kamera (BarcodeDetector).
import { esc } from './core.js';
import { toast } from './ui.js';

export function scannerInput(container, onCode, { placeholder = 'Zeskanuj lub wpisz kod i naciśnij Enter', autofocus = true } = {}) {
  container.innerHTML = `<div class="scan-box"><input type="text" class="scan-in" placeholder="${esc(placeholder)}" autocomplete="off" autocapitalize="off" spellcheck="false">
    <button class="btn primary" data-go>OK</button><button class="btn" data-cam title="Skanuj kamerą">📷 Kamera</button></div>
    <div class="cam-wrap"></div>`;
  const input = container.querySelector('.scan-in');
  const camWrap = container.querySelector('.cam-wrap');
  let busy = false;
  const fire = async (code) => {
    code = String(code || '').trim();
    if (!code || busy) return;
    busy = true;
    try { await onCode(code); } finally { busy = false; input.value = ''; if (!stream) input.focus(); }
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); fire(input.value); } });
  container.querySelector('[data-go]').onclick = () => fire(input.value);

  let stream = null, timer = null, last = '', lastAt = 0;
  const stop = () => {
    clearInterval(timer);
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    camWrap.innerHTML = '';
  };
  container.querySelector('[data-cam]').onclick = async () => {
    if (stream) return stop();
    if (!('BarcodeDetector' in window)) {
      toast('Ta przeglądarka nie obsługuje skanowania kamerą. Użyj Chrome/Edge na Androidzie lub czytnika kodów.', 'error');
      return;
    }
    if (!window.isSecureContext) {
      toast('Kamera wymaga HTTPS (lub adresu localhost).', 'error');
      return;
    }
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      const detector = new window.BarcodeDetector({ formats: formats.filter((f) => ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'data_matrix'].includes(f)) });
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      camWrap.innerHTML = '<div class="camera"><video playsinline muted></video></div><button class="btn sm" style="margin-top:6px" data-stop>Zatrzymaj kamerę</button>';
      camWrap.querySelector('[data-stop]').onclick = stop;
      const video = camWrap.querySelector('video');
      video.srcObject = stream;
      await video.play();
      timer = setInterval(async () => {
        if (busy || video.readyState < 2) return;
        try {
          const codes = await detector.detect(video);
          const v = codes[0]?.rawValue;
          if (v && (v !== last || Date.now() - lastAt > 2500)) {
            last = v; lastAt = Date.now();
            navigator.vibrate?.(80);
            fire(v);
          }
        } catch { /* klatka nieczytelna */ }
      }, 300);
    } catch (e) {
      stop();
      toast('Nie udało się uruchomić kamery: ' + e.message, 'error');
    }
  };
  if (autofocus) setTimeout(() => input.focus(), 50);
  // zatrzymanie kamery po opuszczeniu widoku
  window.addEventListener('hashchange', stop, { once: true });
  return { focus: () => input.focus(), stop };
}

// Krótki sygnał dźwiękowy po skanie
let ctx;
export function beep(ok = true) {
  try {
    ctx = ctx || new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = ok ? 880 : 220;
    g.gain.value = 0.08;
    o.connect(g); g.connect(ctx.destination);
    o.start(); o.stop(ctx.currentTime + (ok ? 0.08 : 0.25));
  } catch { /* brak audio */ }
}
