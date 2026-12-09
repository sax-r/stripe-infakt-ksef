# Stripe → inFakt → KSeF: księgowość, która robi się sama

Automatyzacja księgowości mojej jednoosobowej firmy w **n8n**. Płatności klientów ze Stripe zamieniają się w faktury w inFakt, które raz w miesiącu, po jednym kliknięciu, trafiają do Krajowego Systemu e-Faktur (KSeF). Faktury kosztowe z maila same lądują w inFakt.

## Problem
Klienci z Polski, UK i USA płacą kartą, przelewem Bacs albo Linkiem w Stripe. Każda płatność wymagała ręcznej faktury: właściwa stawka VAT (23% w Polsce, „np” za granicą), odwrotne obciążenie po polsku i angielsku, data sprzedaży, waluta, a od 2026 r. jeszcze wysyłka do KSeF. Do tego koszty z kilkunastu skrzynek i paneli.

## Rozwiązanie
- **Webhook Stripe (tylko do odczytu):** webhook służy wyłącznie jako sygnał. Dane płatności są pobierane ponownie kluczem tylko do odczytu, więc podrobione zdarzenie niczego nie zmieni.
- **Parowanie klientów:** klient Stripe ↔ karta kontrahenta w inFakt (metadane `infakt_client_id`), z kontrolą kraju.
- **Ochrona przed duplikatami:** przed wystawieniem i po wystawieniu (notatka `Stripe: <charge id>` na fakturze).
- **Miesięczna partia:** 1. dnia miesiąca workflow przygotowuje szkice. Powiadomienie na telefon z przyciskami „Zatwierdź / Odrzuć” (człowiek w pętli). Po akceptacji: wystawienie, KSeF i oznaczenie jako opłacone.
- **Koszty:** faktury PDF z archiwum poczty (Nextcloud) są rozpoznawane po nadawcy i temacie i wgrywane do inFakt. Przypomnienie, gdy dostawca pobrał płatność, a faktury brak.
- **Limit kosztów:** wyliczenie, które drobne faktury kosztowe nie opłacają się księgowo (kursy NBP z dnia przed fakturą).
- **Alarmy:** osobny workflow obsługi błędów, powiadomienia bez danych osobowych.

## Efekt
Około 99% księgowości dzieje się automatycznie. Moja rola to akceptacja raz w miesiącu.

## Stack
n8n (self-hosted, Docker) · JavaScript (węzły Code) · Node.js (wgrywanie workflowów przez API n8n, testy) · Stripe API · inFakt API · KSeF · Luxon (strefy czasowe, Europe/Warsaw)

## Struktura
| Ścieżka | Co robi |
|---|---|
| `nodes/` | kod węzłów workflowu „Stripe → inFakt” (filtr, przygotowanie, duplikaty, faktura, KSeF) |
| `partia/` | miesięczna partia: szkice → akceptacja → KSeF → opłacone; limit kosztów |
| `koszty/` | faktury kosztowe z poczty → inFakt, przypomnienia o brakujących PDF |
| `build*.mjs` | budują workflow z plików `nodes/*.js` i wgrywają go przez API n8n (workflow jako kod) |
| `test*.mjs` | testy logiki węzłów bez n8n |

## Testy
```
npm install
npm test
```
Testy uruchamiają kod węzłów na spreparowanych danych: stawki VAT, waluty, Bacs, duplikaty, błędy API, KSeF, limit kosztów.

## Bezpieczeństwo
- Klucze API tylko w credentialach n8n, nigdy w kodzie. Ścieżki webhooków w plikach poza repo (`.gitignore`).
- Klucz Stripe z uprawnieniami tylko do odczytu.
- Wszystkie dane klientów w testach są fikcyjne.
