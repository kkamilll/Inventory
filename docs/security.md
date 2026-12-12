# Bezpieczeństwo

## Zastosowane zabezpieczenia

| Obszar | Rozwiązanie |
|---|---|
| Hasła | skrót scrypt z losową solą, minimum 8 znaków |
| Sesje | JWT w ciasteczku `httpOnly` + `SameSite=Lax` (`Secure` w produkcji); zmiana hasła, reset przez administratora i „Wyloguj ze wszystkich urządzeń” unieważniają wcześniejsze sesje |
| Logowanie | limit 10 prób na 15 minut z jednego adresu IP |
| CSRF | zapytania modyfikujące wymagają nagłówka `X-Requested-With` |
| XSS | escapowanie danych w szablonach, walidacja pól (np. kolor kategorii), nagłówek **CSP** (`script-src 'self'`, bez skryptów inline) |
| Uprawnienia | sprawdzane na serwerze dla każdej operacji; ceny, koszty i klucze licencji ukryte przed rolami bez dostępu |
| SQL | wyłącznie zapytania parametryzowane; sortowanie i kolumny z białej listy |
| Pliki | zapis pod losową nazwą; podgląd w przeglądarce tylko dla obrazów i PDF, z osobną restrykcyjną polityką CSP |
| Nagłówki | `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS (przy HTTPS) |
| Dane offline | po wylogowaniu usuwane z pamięci urządzenia |
| Zależności | 5 bibliotek; `npm audit` bez podatności |

## Wymagania przy wdrożeniu

- **Tylko HTTPS**, np. przez Caddy lub nginx z Let's Encrypt.
- Ustaw własne `JWT_SECRET` i `ADMIN_PASSWORD`; zmień hasło administratora po pierwszym logowaniu.
- **Nie uruchamiaj `npm run seed` na serwerze:** czyści dane i tworzy konta demo ze słabymi hasłami. Przy `NODE_ENV=production` skrypt odmawia działania.
- Przechowuj kopie zapasowe także poza serwerem. Zawierają skróty haseł, więc traktuj je jak dane poufne.

## Możliwe dalsze kroki

- logowanie dwuetapowe (2FA / TOTP)
- logowanie przez Microsoft 365 / Google (SSO)
- polityka siły haseł i blokada konta po nieudanych próbach (zamiast limitu per IP)
