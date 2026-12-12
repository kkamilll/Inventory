// Pole podpisu odręcznego (palec, rysik, mysz). Zwraca obraz PNG jako data URL.
export function signaturePad(container, { label = 'Podpis pracownika' } = {}) {
  container.innerHTML = `<div class="sig-wrap"><div class="row" style="justify-content:space-between"><label class="small" style="font-weight:600;color:var(--muted)">${label}</label>
    <button type="button" class="btn sm ghost" data-clear>Wyczyść</button></div>
    <canvas class="sig-canvas" aria-label="${label}"></canvas><div class="small muted">Podpisz palcem, rysikiem lub myszą (opcjonalnie)</div></div>`;
  const canvas = container.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  let drawing = false, empty = true, last = null;
  const resize = () => {
    const r = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = r.width * dpr;
    canvas.height = r.height * dpr;
    ctx.scale(dpr, dpr);
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111827';
    empty = true;
  };
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  canvas.addEventListener('pointerdown', (e) => { drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); e.preventDefault(); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    const p = pos(e);
    ctx.beginPath(); ctx.moveTo(...last); ctx.lineTo(...p); ctx.stroke();
    last = p; empty = false;
  });
  const end = () => { drawing = false; };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  container.querySelector('[data-clear]').onclick = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); empty = true; };
  requestAnimationFrame(resize);
  return { get: () => (empty ? null : canvas.toDataURL('image/png')), isEmpty: () => empty };
}
