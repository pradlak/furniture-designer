---
name: publikuj
description: Wysyła zmiany na GitHuba (gałąź dev) i publikuje stronę meblesamemu.pl (npm run deploy → gałąź prod → Cloudflare Pages). Z argumentem "git" tylko wysyła na GitHuba, bez publikacji.
disable-model-invocation: true
argument-hint: "[git]  (bez argumentu: git + publikacja; „git” — tylko wysłanie na GitHuba)"
---

# Publikacja strony „Meble Samemu”

Uruchomienie tego skilla przez użytkownika JEST wyraźną zgodą na push (i na publikację, jeśli nie podano argumentu `git`).
Argument: `$ARGUMENTS` — jeśli zawiera „git” (albo „tylko git”, „bez publikacji”), zrób tylko kroki 1–5 i pomiń krok 6.

Odpowiadaj użytkownikowi po polsku, prosto (nie zna dobrze npm/gita).

## Kroki

1. **Gałąź.** `git branch --show-current` — musi być `dev`. Jeśli nie, zatrzymaj się i zapytaj.

2. **Co się zmieniło.** `git status` oraz `git diff --stat`. Przejrzyj diff (`git diff`) — zwłaszcza pliki, których nie zmieniałeś w tej rozmowie (mogą być z wcześniejszych sesji). Nie commituj plików z sekretami (`.dev.vars`, `.env`, klucze) ani śmieci (`dist/`, pliki tymczasowe). Jeśli coś wygląda podejrzanie — zapytaj przed commitem.

3. **Build.** `npx vite build`, potem `rm -rf dist`. Jeśli build się nie udaje — napraw albo zatrzymaj się i powiedz co jest nie tak. Nic nie wysyłaj z błędnym buildem.

4. **Migracje bazy (D1).** Sprawdź, czy w tym commicie są nowe pliki w `migrations/` (`git status migrations` / `git diff --name-only origin/dev -- migrations`).
   Jeśli tak — NIE publikuj od razu. Powiedz użytkownikowi, żeby najpierw sam uruchomił:
   `npx wrangler d1 migrations apply meblesamemu --remote`
   i dopiero po jego potwierdzeniu kontynuuj.

5. **Commit i push dev.**
   - `git add` konkretnych plików (nie `git add -A` na ślepo), commit z polskim opisem w stylu poprzednich commitów (`git log --oneline -5`) — jedna linia, wymienione najważniejsze zmiany po przecinku.
   - Jeśli nie ma nic do commitu, a `dev` jest już wypchnięty — przejdź dalej.
   - Przy wariancie „git”: `git push origin dev` i koniec (NIE dotykaj gałęzi `prod`).

6. **Publikacja.** `npm run deploy` (skrypt `scripts/deploy.mjs`: build, push `dev`, fast-forward `prod`, push `prod`). Cloudflare Pages wystawia nową wersję w 1–2 minuty.
   Jeśli skrypt zgłosi, że `prod` ma zmiany, których nie ma w `dev` — zatrzymaj się i opisz sytuację, nie rób force-push.

7. **Podsumowanie** dla użytkownika (krótko, po polsku): hash i opis commitu, co zostało opublikowane, czy trzeba coś zrobić ręcznie (migracja), i że strona odświeży się za 1–2 minuty (Ctrl+F5).
