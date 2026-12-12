# Inwentaryzacja

System ewidencji i inwentaryzacji majątku firmy: sprzęt z kodami QR, wydania pracownikom z podpisem i protokołem, transfery między oddziałami, serwis, spisy z natury ze skanowaniem (także offline), materiały, licencje, raporty i powiadomienia e-mail.

Działa lokalnie bez konfiguracji (SQLite), a na hostingu z PostgreSQL.

## Szybki start

Wymagany [Node.js](https://nodejs.org/) 22.13+ (zalecany 24 LTS).

```bash
npm install
npm run seed   # opcjonalnie: dane demo
npm start      # http://localhost:3000
```

Logowanie: `admin@firma.pl` / `admin123`. Zmień hasło po pierwszym logowaniu.

Dane demo zawierają też konta z innymi rolami: `it@firma.pl` / `it123456`, `ksiegowosc@firma.pl` / `ksieg123`, `spis@firma.pl` / `spis1234`, `podglad@firma.pl` / `podglad1`.

## Funkcje

- **Zasoby:** automatyczne numery, kategorie z własnymi polami, gwarancje, leasing, etykiety QR, import i eksport CSV, akcje zbiorcze
- **Wydania i zwroty:** termin zwrotu, podpis na ekranie, protokoły do druku lub PDF
- **Inwentaryzacja:** skanowanie czytnikiem lub kamerą, braki i nadwyżki, rozliczenie różnic, praca bez internetu
- **Transfery, serwis, materiały eksploatacyjne, licencje** (z przypisaniami do osób i sprzętu)
- **13 raportów:** m.in. amortyzacja, leasingi, gwarancje, koszty serwisu
- **Automatyzacja:** codzienne podsumowanie e-mail z alertami, automatyczne kopie zapasowe
- **Role i bezpieczeństwo:** 5 ról, dziennik zmian, CSP, ochrona CSRF, unieważnianie sesji
- **Wygoda:** motyw jasny i ciemny, widok mobilny, instalacja jako aplikacja (PWA)

## Komendy

| Komenda | Opis |
|---|---|
| `npm start` | uruchomienie |
| `npm run dev` | uruchomienie z automatycznym restartem po zmianach |
| `npm test` | testy API |
| `npm run seed` | **czyści bazę** i wgrywa dane demo (zablokowane przy `NODE_ENV=production`) |
| `npm run create-admin -- email haslo` | tworzy administratora albo resetuje mu hasło |

## Dokumentacja

- [Wdrożenie na hosting i konfiguracja](docs/hosting.md)
- [Bezpieczeństwo](docs/security.md)

**Technologie:** Node.js (wbudowany `node:sqlite`), Express 5, PostgreSQL, frontend w czystym JavaScript bez kroku budowania.
