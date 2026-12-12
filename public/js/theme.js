// Ładowany w <head> przed CSS, żeby nie było mignięcia złym motywem (osobny plik — CSP blokuje skrypty inline).
document.documentElement.dataset.theme = localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
