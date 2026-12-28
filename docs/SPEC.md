# SPEC.md — Literomania (Polska gra słowna)

## 1. Cel i filozofia projektu
Osobisty projekt hobbystyczny (offline-first, projektowany pod ekran telefonu) inspirowany mechaniką Scrabble. Celem jest przyjemna rozgrywka oparta na normalnych polskich słowach zamiast turniejowego żonglowania dziwnymi dwuliterówkami.

Dwa główne wyróżniki względem istniejących aplikacji (np. Literaków):
1. **14 liter na stojaku (2 stojaki 2×7)** jako podstawowy wariant gry — ogranicza losowość i pozwala układać dłuższe, ciekawsze wyrazy (z opcją przełączenia na klasyczne 7 liter).
2. **„Ludzki” bot + analiza precyzji** — bot układa sensowne, dłuższe słowa i unika maszynowego doklejania równoległych „sklejek” z 2–3 dwuliterówek na przecięciach, a gracz po partii dostaje ocenę precyzji swoich ruchów.

---

## 2. Zasady rozgrywki

### Plansza i płytki
- Siatka **15×15** z polami premiowymi (`2L`, `3L`, `2W`, `3W`) oraz polem startowym na środku `(7, 7)`.
- Standardowy polski rozkład liter i punktacja (98 liter bazowych; w MVP v0.1 bez blanków, ale typ płytki od początku zawiera pole `isBlank: boolean` pod późniejsze dodanie 2 blanków).
- Parametr konfiguracyjny `bagMultiplier` (domyślnie `1`) umożliwiający w przyszłości testowanie większego woreczka przy grze 3–4 osobowej na 14 literach.

### Walidacja mechaniczna (nienaruszalna)
Działa zawsze, niezależnie od trybu słownika:
- Wszystkie płytki mieszczą się na planszy i nie nadpisują zajętych pól.
- Nowe płytki leżą w jednej linii (poziomo lub pionowo) i tworzą ciągły wyraz (z uwzględnieniem istniejących płytek po drodze).
- Pierwszy ruch musi przechodzić przez `(7, 7)`; każdy kolejny musi stykać się z przynajmniej jedną istniejącą płytką.
- Gracz może położyć wyłącznie płytki obecne na swoim stojaku.
- Punktacja obejmuje słowo główne oraz wszystkie słowa powstałe na przecięciach; premie polowe działają wyłącznie dla nowo położonych płytek.

### Koniec partii i wymiana
- **MVP v0.1:** partia kończy się, gdy woreczek jest pusty i któryś gracz zejdzie do 0 płytek, albo gdy wszyscy gracze spasują 2 kolejki z rzędu.
- **v1.x:** wymiana liter kosztem utraty tury (gdy w woreczku zostało min. 7 płytek) oraz opcjonalny przełącznik końcówki (odejmowanie punktów za pozostałe płytki / poluzowanie reguł przy pustym woreczku).

---

## 3. Słownik i walidacja słów

### Filozofia i źródło
- Otwarte zasoby języka polskiego (Morfologik / SJP.pl) oczyszczane offline skryptem Pythona i filtrowane listą frekwencyjną (np. OpenSubtitles / `wordfreq`), żeby odsiać turniejowe dziwolągi.
- **Zasada nienegocjowalna:** brak nazw własnych.
- **Zasada elastyczna:** preferowane formy podstawowe (do dopracowania w testach: liczba mnoga w mianowniku, rodzaje przymiotników).

### Struktura 3 zasobów (docelowo)
1. **Główny słownik gry** — zatwierdzone, popularne słowa (z nich korzysta bot).
2. **Waitlista** — nieznane słowa zaakceptowane przez graczy podczas partii (do późniejszej weryfikacji).
3. **Baza referencyjna** — pełniejszy słownik pod weryfikację VAR i komunikaty zwrotne (np. „to forma odmieniona”).

### Tryby walidacji i atomowość ruchu
| Tryb | Działanie |
|---|---|
| **Pełna kontrola** | System pyta osobno o każde nieznane słowo (główne i każde przecięcie). |
| **Bez ograniczeń** | Akceptuje każde słowo bez sprawdzania słownika (mechanika planszy nadal aktywna). |
| **Klasyczny** | Automatycznie odrzuca ruch z nieznanym słowem. |

**Atomowość:** odrzucenie choćby jednego słowa (głównego lub na przecięciu) anuluje cały ruch — plansza nigdy nie jest zapisywana częściowo.

---

## 4. Bot i system precyzji ruchów

### Algorytm i „ludzkie” zachowanie bota
- **Wyszukiwanie:** w v1 skanowanie posortowanego słownika od najdłuższych słów (histogramy liter + dopasowanie do kotwic na planszy); w późniejszych wersjach opcjonalnie Trie/GADDAG. Silnik bota docelowo działa w **Web Workerze**, żeby nie blokować UI.
- **Asymetria zasad wobec sklejek:** gracz ma pełne prawo układać równoległe sklejki z wieloma przecięciami i dostaje za nie pełne punkty. **Bot jest za nie karany** (wysoka kara lub blokada dla `crossWordsCount >= 2`), żeby nie zamieniał planszy w nieludzki mur dwuliterówek.
- **Poziomy trudności (v1.x):**
  - *Łatwy:* gra normalne, dłuższe słowa (5–7 liter), które otwierają planszę, ale nie poluje na premie `3W`/`3L` i trzyma `crossCount <= 1`.
  - *Średni:* 5–8 liter, poluje na premie, `crossCount <= 1`.
  - *Trudny:* wykorzystuje potencjał 14 liter, balansuje stojak (*leave values*) i otwartość planszy, ale nadal bez spamu dwuliterówek.

### Precyzja ruchów (Game Review)
Dla każdego ruchu gracza (liczone asynchronicznie w tle lub w podsumowaniu partii) obliczamy dwie metryki względem stanu planszy sprzed ruchu:
- **Precyzja ogólna („ludzka”):** $\frac{P_{\text{gracz}}}{P_{\text{max\_ludzkie}}} \times 100\%$ (porównanie do najlepszego „czystego” ruchu bez sklejek; jeśli gracz sam ułoży genialną sklejkę, może przekroczyć 100%).
- **Precyzja dokładna (silnikowa):** $\frac{P_{\text{gracz}}}{P_{\text{max\_absolutne}}} \times 100\%$ (porównanie do absolutnego maksimum punktowego).
- Podsumowanie po partii pokazuje średnią precyzję oraz 1–2 największe przegapione szanse (np. zagrane słowo vs najlepsze dostępne słowo na planszy).

---

## 5. UX i ergonomia na telefonie (viewport ~360–420 px)
- **Stojak 2×7 (14 stałych slotów):** puste sloty zostają na miejscu jako `null` (brak automatycznego zsuwania liter), co pozwala roboczo grupować litery na górnym i dolnym rzędzie.
- **Przeciąganie płytek:** wyłącznie przez **Pointer Events** (`touch-action: none`) z progiem ruchu ok. 6–8 px rozróżniającym kliknięcie (zaznaczenie) od przeciągnięcia (zamiana miejscami / przeniesienie na wolny slot).
- **Zoom i kamera planszy:**
  - *Tap-to-zoom* (kliknięcie oddalonej planszy przybliża okolice pola pod kciuk) oraz *pinch-to-zoom*.
  - **Auto-centrowanie / edge panning:** przy dokładaniu kolejnych liter długiego słowa lub przeciąganiu płytki w stronę krawędzi ekranu plansza płynnie przesuwa się sama, trzymając aktywny obszar na środku. Ręczne przesunięcie planszy palcem wyłącza `autoFollow` do momentu położenia kolejnej litery.
- **Pasek akcji pod stojakiem:** `Pasuj`, `Graj`, `Mieszaj`, `Zbierz` (cofa niezatwierdzone płytki z planszy na stojak), w v1.x `Wymień`.
- **Czytelna, płaska estetyka:** kolorystyka płytek zależna od wartości punktowej (1, 2, 3, 5+ pkt).

---

## 6. Gra ze znajomymi
- **Pass-and-Play (na jednym urządzeniu):**
  - Ekran-kurtyna (`PASS_DEVICE`) między turami zasłaniający stojak poprzedniego gracza.
  - Głosowanie nad nieznanymi słowami (`VOTING_OVERLAY`): stojak autora ruchu jest zasłonięty; autor nie głosuje; pozostali klikają TAK/NIE; remis = odrzucenie; tryb domyślny: większość (z opcją zmiany na jednomyślność przy tworzeniu partii).
- **Opcjonalny tryb lokalno-sieciowy (daleka przyszłość):** prywatne pokoje na krótki kod (np. `ABCD`) przez WebSocket / Supabase Realtime, żeby każdy znajomy widział własny stojak na swoim telefonie — bez kont, rankingu i matchmakingu.

---

## 7. Architektura i roadmapa

### Przepływ danych (silnik)
1. `analyzeMove(state, placement)` — czysta funkcja bez mutacji; waliduje mechanikę, liczy punkty, zwraca `MoveProposal` wraz z listą słów do potwierdzenia.
2. `GameDecisions` — warstwa decyzyjna zwracająca `Promise<boolean>` (tryb klasyczny / potwierdzenia gracza / głosowanie znajomych).
3. `commitMove(state, proposal)` — zwraca nowy stan gry, dopisuje ruch do `history` (pod Undo, replay i analizę precyzji) oraz zwraca `events` (`TILES_PLACED`, `WORDS_SCORED`, `TILES_DRAWN`) pod przyszłe animacje (np. GSAP + Lottie + dźwięk).

### Etapy wdrożenia
- **MVP (v0.1 — „Da się zagrać z botem”):**
  - Plansza 15×15, 14 liter (bez blanków), stojak 2×7 z przesuwaniem + `Mieszaj`/`Zbierz`.
  - Pełna walidacja mechaniczna, punktacja, historia ruchów.
  - Wstępny słownik JSON z Pythona + proste potwierdzanie nieznanych słów.
  - Jeden sensowny bot skanujący słownik od góry z karą za dwuliterowe sklejki.
  - Prosty koniec partii.
- **v1.1 (Komfort i UX mobile):** tap-to-zoom z auto-centrowaniem, blanki, wymiana liter, szkicownik słów koncepcyjnych, cofanie ruchów (Undo), 3 poziomy bota w Web Workerze.
- **v1.2 (Analiza i offline):** precyzja ruchów (ogólna i dokładna) + podsumowanie partii, PWA (Service Worker + IndexedDB), statystyki lokalne.
- **v1.3 (Znajomi i słownik):** Pass-and-Play z kurtyną i głosowaniem, waitlista słów, VAR i inteligentny feedback.
- **v2.0 (Opcjonalnie):** prywatne pokoje z kodem (każdy na swoim telefonie), animacje (GSAP/Lottie/dźwięk), ewentualna paczka Android (Capacitor).