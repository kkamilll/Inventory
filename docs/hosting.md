# Wdrożenie i konfiguracja

## Opcja A: serwer VPS z Dockerem (zalecana)

```bash
cp .env.example .env     # ustaw JWT_SECRET, ADMIN_PASSWORD, POSTGRES_PASSWORD (i SMTP_*, jeśli chcesz e-maile)
docker compose up -d     # aplikacja + PostgreSQL, dane w wolumenach
```

Przed aplikacją postaw reverse proxy z HTTPS, np. [Caddy](https://caddyserver.com/), który sam pobiera certyfikat:

```
inwentarz.firma.pl {
  reverse_proxy localhost:3000
}
```

Długi losowy sekret wygenerujesz poleceniem:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

## Opcja B: platforma typu Render, Railway lub Fly.io

1. Utwórz usługę Node.js: polecenie budowania `npm ci`, polecenie startu `npm start`.
2. Dodaj bazę PostgreSQL i ustaw zmienną `DATABASE_URL`.
3. Ustaw `NODE_ENV=production`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `TZ=Europe/Warsaw`.
4. Podłącz trwały dysk i ustaw `DATA_DIR` na jego ścieżkę. Bez tego załączniki i kopie automatyczne znikną przy restarcie.

Tabele tworzą się i aktualizują same przy starcie (migracje w `server/schema.js`).

## Przeniesienie danych z komputera na hosting

Lokalnie: **Ustawienia → Kopia z załącznikami**. Na hostingu: **Ustawienia → Przywróć z pliku**. Działa w obie strony i między SQLite a PostgreSQL.

## Po wdrożeniu, w aplikacji

- **Ustawienia → Publiczny adres aplikacji:** kody QR na etykietach staną się linkami, które otwierają kartę zasobu po zeskanowaniu zwykłym aparatem telefonu.
- **Ustawienia → Powiadomienia e-mail:** odbiorcy i godzina codziennego podsumowania. Przycisk „Podgląd” pokazuje, co zostanie wysłane.
- **Ustawienia → Automatyczna kopia:** domyślnie codziennie, przechowywane jest 14 ostatnich kopii (`DATA_DIR/backups`). Warto je okresowo kopiować poza serwer.

## Zmienne środowiskowe

Lokalnie wszystkie są opcjonalne. Wzór znajdziesz w [`.env.example`](../.env.example).

| Zmienna | Domyślnie | Opis |
|---|---|---|
| `PORT` | `3000` | port serwera |
| `DATABASE_URL` | *(puste = SQLite)* | adres PostgreSQL |
| `DATA_DIR` | `./data` | baza SQLite, załączniki, kopie, sekret sesji |
| `JWT_SECRET` | generowany | sekret sesji; na hostingu ustaw własny |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | `admin@firma.pl` / `admin123` | pierwsze konto; w produkcji bez hasła powstaje losowe i trafia do logu |
| `NODE_ENV` | — | `production`: ciasteczka tylko po HTTPS, ukryte szczegóły błędów, blokada `seed` |
| `TRUST_PROXY` | `1` w produkcji | liczba reverse proxy przed aplikacją |
| `SESSION_HOURS` | `12` | czas trwania sesji |
| `MAX_UPLOAD_MB` | `15` | limit rozmiaru załącznika |
| `PGSSL` | `require` dla zdalnych baz | `disable`, `require` lub `strict` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | — | serwer poczty dla powiadomień |
| `TZ` | strefa systemu | strefa czasowa harmonogramu, np. `Europe/Warsaw` |

## Skanowanie kamerą i praca offline

- Kamera działa w Chrome lub Edge na Androidzie i wymaga HTTPS (lub adresu `localhost`). Czytnik kodów USB lub Bluetooth działa wszędzie.
- Aplikację można zainstalować z przeglądarki („Dodaj do ekranu głównego”), również tylko przez HTTPS.
- W trakcie inwentaryzacji skany zrobione bez internetu zapisują się na urządzeniu i wysyłają same po odzyskaniu połączenia. Wcześniej otwarte strony działają offline z ostatnio pobranymi danymi.
