// Przyciski „Drukuj” na stronach do druku (etykiety, protokoły, arkusze) — bez skryptów inline (CSP).
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-print]')) window.print();
});
