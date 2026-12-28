# AGENTS.md — Polska gra słowna 'Literomania' (14 liter)

## Stos i komendy weryfikacyjne
- Vite + TypeScript (`strict: true`), bez frameworków UI (czysty DOM + CSS).
- Testy jednostkowe: Vitest.
- Weryfikacja po zmianach (uruchamiaj przed oddaniem zadania):
  - `npm run typecheck`
  - `npm test`

## Domena gry (MVP v0.1)
- Plansza 15×15 z polami premiowymi (`2L`, `3L`, `2W`, `3W`) i polem startowym `(7, 7)`.
- Stojak gracza: **14 stałych slotów** (2 rzędy po 7, wolny slot = `null`).
- Język polski (32 litery). W MVP v0.1 pomijamy blanki (jokery), ale zachowujemy pole `isBlank: false` w typie płytki.
- Mechanika planszy jest nienaruszalna; walidacja słownikowa działa osobno.

## Architektura (twarde reguły)
1. **Ścisła separacja warstw**:
   - `src/engine/` — czysta logika gry (typy, plansza, woreczek, walidacja, punktacja). **ZAKAZ** używania `document`, `window`, `localStorage`, `alert`/`confirm`.
   - `src/dictionary/` — ładowanie słownika i sprawdzanie słów.
   - `src/bot/` — silnik bota (docelowo Web Worker, zero dostępu do DOM).
   - `src/ui/` — wyłącznie renderowanie DOM, obsługa Pointer Events, zoom i kliknięcia.
2. **Atomowość i brak mutacji przy analizie**:
   - `analyzeMove(state, placement)` to czysta funkcja — nie modyfikuje stanu gry.
   - `commitMove(state, proposal)` zwraca nowy stan gry oraz listę zdarzeń tury (`events`) pod przyszłe animacje.
3. **Zero nieproszonych zależności**: nie instaluj żadnych nowych paczek npm bez wyraźnej zgody użytkownika.

## Standard pracy agenta
- **Plan przed kodem**: przed utworzeniem lub edycją plików przedstaw krótki plan (lista plików, kluczowe sygnatury, przypadki brzegowe) i poczekaj na akceptację.
- **Uczciwe testy**: jeśli test jednostkowy nie przechodzi, napraw logikę — nigdy nie osłabiaj ani nie usuwaj asercji w teście, żeby wymusić zielony wynik.
- **Minimalizm**: pisz prosty, czytelny kod bez nadmiarowych abstrakcji i zbędnych komentarzy opisujących oczywistości.
- Pełna specyfikacja i roadmapa gry są w docs/SPEC.md — nie implementuj stamtąd funkcji, dopóki wprost nie zlecę danego zadania.