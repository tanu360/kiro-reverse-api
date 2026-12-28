# AGENTS.md

Rules for every person and coding agent working on this project. They cover the Go server, the admin UI in `ui`, the tunnel helper in `helper/kiro-tunnel`, `.github` and the docs. When a rule here and a habit disagree, the rule wins.

## Engineering principles

1. **No backward compatibility.** Delete outdated code outright. No compatibility layers, no migration scripts, no backup or fallback paths. The one exception is data users already saved: keep the startup migrations in `config` and `db` that carry it over.
2. **Simplest implementation that meets current needs.** No speculative abstractions, and no configuration layers added "just in case we need them later".
3. **Grow in layers.** Get a minimal end-to-end version working first, then add to it once it runs. Never tear down something that works because of complexity that might arise later.
4. **Modular components, clear separation of concerns.**
5. **Prefer mature, maintained third-party libraries.** Do not rewrite one yourself unless there is a compelling reason.
6. **Check existing dependencies first.** Before adding a package or writing your own code, look at what the project's current dependencies already do. Do not assume a library lacks a feature without checking.
7. **Decide architecture for the long term.** No "make it work for now and deal with it later" stopgaps.
8. **Follow proven patterns.** Look at how mature products solve the same problem and use their patterns instead of inventing new ones.

## Project

- A Go proxy that serves the Anthropic Messages, OpenAI Chat Completions and OpenAI Responses APIs from a pool of Kiro accounts, with an admin panel at `/` and a panel for API key holders at `/user`. One binary, one SQLite file (`kiro.db` in `DATA_DIR`).
- The Go module at the root is `kiro-proxy`. `main.go` wires the packages together:
  - `proxy`: HTTP handlers, request and reply translation, calls to Kiro, the admin API, the request log, alerts and metrics.
  - `config`: settings, accounts and API keys, kept in memory and saved through `db`. `pool`: which account serves a request, cooldowns and limits. `auth`: sign-in methods and token refresh.
  - `proxypool`: outbound proxies. `tunnel`: the public link. `updater`: self-update. `totp`: two-factor codes. `textfmt`: numbers and durations in English text. `logger`: the server log.
- `helper/kiro-tunnel` is a module of its own on a newer Go, because Tailscale needs it. Never import Tailscale from the root module.
- The admin UI in `ui` is a React 19 single-page app: TypeScript strict, Vite, Tailwind 4, Base UI, TanStack Router, Query and Table, `motion`. `ui/embed.go` embeds `ui/dist` in the binary. Only `ui/dist/.keep` is committed.
- The UI's package manager is `pnpm`; its scripts run with `npm run` too.
- `tsc` is TypeScript 7 (`@typescript/native`). The package named `typescript` is TypeScript 6, because `typescript-eslint` still needs its API. Merge the two once it supports TypeScript 7.

## Dev server

- `cd ui && npm run dev:mock` runs the whole panel on mock data from MSW, with no Go server. `npm run dev` runs it against a real one.
- Vite allows one dev server per checkout. Before you start one, check whether one is running, and never stop one you did not start.
- Every endpoint the UI calls has a mock: `ui/src/features/<feature>/mocks.ts` for a feature, `ui/src/lib/mocks` for what features share. Change the mock in the same change as the endpoint, with data that shows every state.

## Search before you build

- Before you write a function, component, hook, style or type, search the repo for one that already does the job. Use it or extend it.
- If two places need the same thing, move it to one shared place and make both use it. Never copy code.
- Shared UI code lives here:
  - `ui/src/components/ui`: the base controls (button, dialog, select, menu, field). `ui/src/components/shared`: larger parts built from them, such as `settings-rows`, `section-card`, `data-table`, `option-select`, `confirm-dialog`, `responsive-dialog`, `empty-state`, `error-state`, `copy-button`, `external-link` and `info-hint`.
  - `ui/src/components/layout`: the shell, sidebar, header, theme and command menu. `ui/src/components/charts`: charts and their tooltips.
  - `ui/src/hooks`: hooks used by more than one feature. `use-focus-on-mount` replaces the `autoFocus` attribute on DOM elements.
  - `ui/src/lib/api`: one file per API area, with every request, type and query key. `server-errors.ts` maps a server error code to its message.
  - `ui/src/lib/format.ts`: every number, date, size and duration shown to a person. `clipboard.ts`: copying. `storage.ts`: localStorage. `privacy.tsx`: masked emails. `utils.ts`: `cn` and small helpers.
  - `ui/src/features/<feature>`: a page and everything only that page uses, with its `locales`, `mocks.ts` and tests. A feature's code moves to a shared folder when a second feature needs it.
  - `ui/src/test`: test helpers. `render.tsx` renders with providers, `dom.ts` finds elements, `match-media.ts` sets the screen size, `requests.ts` records writes.
  - `ui/src/index.css`: every colour, radius and surface token, in light and dark.
- `ui/src/routeTree.gen.ts` is generated. Never edit it.

## Go server

- Handle every error where it can be acted on, or return it with context (`fmt.Errorf("...: %w", err)`). Never drop one.
- Code that several requests reach at once is safe under `go test -race`.
- There is no first-token timeout. Reasoning models stay silent for minutes, so a slow first byte is not a failure.
- A new default is the best choice for a fresh install today. Keep the other options selectable, and keep what the user already saved.
- What API clients see follows the official Anthropic and OpenAI APIs: field names, event order, status codes and error shapes. Never invent a field in a standard reply. Check a change on all three APIs, streaming and not.
- A new setting is complete only with all of its parts: the value and its default in `config`, validation in the admin API, a card in `ui/src/features/settings/sections`, its entry in the settings search, its mock, five translations, the READMEs and tests.
- Tests use `httptest` servers and made-up accounts. They never call Kiro, read a real `kiro.db` or use a real token.
- When you check something with a real account, use a separate server with its own `DATA_DIR` and port. Never refresh a token there: it can end the live server's sign-in.
- An admin API error has a stable code. Add the same code to `ui/src/lib/api/server-errors.ts`: `proxy/error_codes_contract_test.go` fails without it.
- Never log or return an OAuth token, a refresh token, a full API key, a password or a proxy password. Mask them as the code nearby does.
- Every behaviour change comes with a test that fails without it.

## Design

- Keep a component's current sizes, gaps, icon scale and look unless asked to change them. A refactor or lint fix changes nothing a user can see.
- Use the existing controls. In settings, a choice of more than three options is a dropdown (`option-select`), and an on/off setting is a switch.
- Elements of the same kind in the same role match everywhere: height, gap, corner radius, padding, text size, icon size and hover. Before you type a value, find the nearest element of the same kind and use its value.
- Colours come from the tokens in `index.css`, so each one works in light and dark. `src/test/token-lint.test.ts` rejects raw colours and arbitrary visual values.
- Translations are up to twice as long as the English. A label wraps or truncates without breaking the row, and nothing has a fixed width that only fits English.
- Everything works with the keyboard and on touch. After an action removes the focused button, a dialog closes or a row goes away, focus moves to a sensible place, never to the page body.
- Check every changed view at 390, 768 and 1440 px wide, in light and dark, with no console errors and no sideways scroll.

## Text and translations

- No hardcoded text in the UI, in any language. Everything a person can read or hear comes from a locale file through `t()`: labels, buttons, placeholders, tooltips, `aria-label`, `alt`, page titles, `announce()` messages, empty states and errors.
- Only values stay in the code: product and model names, URLs, ids and code samples. If `src/test/hardcoded-text.test.ts` flags one, add it to its allowlist with a reason. Never add a sentence or a label there.
- All five languages (`en`, `ja`, `pt-BR`, `vi`, `zh`) change in the same commit. A new or reworded English text gets a real translation in the other four, never a copy of the English or a note to translate it later.
- Never branch on the language in a component, such as `lang === "zh" ? ... : ...`. The difference belongs in the locale files.
- Never build a sentence from pieces with `+`, a template string or `join`: word order differs between languages. Write one key with `{name}` parameters, and `_one` and `_other` keys for a count.
- Numbers, credits, dates, sizes and durations go through `ui/src/lib/format.ts`, never `toLocaleString()` or a hand-written unit.
- One thing has one name in each language, on every page. Before you translate a term, search that language's files for the word already used. `src/test/locale-copy.test.ts` lists the fixed terms: add one there when two words for the same thing turn up.
- Text the server sends to the panel needs a translation too. An admin error, a ban reason, a request's error type or stop reason has a fixed code or value that the UI maps to a key. The server's English shows only for details that come from Kiro or another service.
- Server logs, errors to API clients and alert messages are in English.
- Write short, plain sentences that say what happens.
- When a feature or setting changes, update it in `README.md` and in the four translated READMEs, which keep the same lines in the same order. A label in bold there is spelled exactly as in that language's UI.
- A new language needs its locale files in every `locales` folder, an entry in `LANGUAGES` in `ui/src/lib/i18n`, the changelog in `version.json`, the boot script in `ui/index.html`, a README, a `docs/SCREENSHOTS` page and its screenshots.

## Screenshots

- `screenshots/<language>/<page>-<light|dark>.webp` are used by the READMEs and `docs/SCREENSHOTS*.md`. When a release changes how a page looks, retake that page in all five languages and both themes.
- Take them from the mock data only, 1440 px wide at 2x, never from a real server.
- Keep test screenshots and capture scripts out of the repo, and delete them when the check is done.

## Comments

- Default to no comment. Good names and small functions explain the code.
- Keep a comment only when the code cannot say it and getting it wrong would break something: how Kiro or a client really behaves, a browser or library quirk, a security reason, or where a hard-to-guess number comes from.
- Never write a comment that restates the code, narrates a change or labels a section.
- In the UI a kept comment is one short line. In Go, a package comment and a doc comment on a non-obvious function may be longer, but only as long as the reason needs.
- Never leave commented-out code, TODO notes or change logs in source.

## Dead code and maintainability

- No dead files, unused exports, unused types, unused dependencies, unused CSS, unused translation keys or unreachable branches.
- Delete what a change makes obsolete in the same change: code, tests, mocks, translations, styles, docs and screenshots.
- Small focused functions and files, clear names, no magic numbers or strings without a named constant.
- Types describe real shapes: no `any`, no loose `Record<string, unknown>` where the shape is known.

## Lint: zero findings

Every change leaves the whole repo with zero errors and zero warnings. All of these gates must pass clean.

In `ui`:

- `npm run lint`: Biome (format, imports and its recommended rules), then ESLint with `typescript-eslint` strict and stylistic type-checked rules, `react-hooks`, `jsx-a11y` and `better-tailwindcss`, run with `--max-warnings 0`.
- `npm run typecheck`, `npm run knip` and `npm run build`.
- `npm test` and `npm run test:e2e`.

At the root, and in `helper/kiro-tunnel`:

- `gofmt -l .` prints nothing, and `go vet ./...` and `go test ./...` pass.

Never weaken a gate: no rule turned off, no ignore added, no `--max-warnings` raised, no severity lowered, no file excluded. There are two exceptions. One is a value that is not text in the allowlist of `hardcoded-text.test.ts`, with its reason. The other is `execCommand` in `ui/src/lib/clipboard.ts`: it is deprecated, but nothing else can copy text when the panel is opened over plain HTTP.

## No fake fixes

- Never use `eslint-disable`, `biome-ignore`, `@ts-ignore`, `@ts-expect-error`, `@ts-nocheck` or `//nolint`. ESLint ignores inline config (`noInlineConfig`), so a disable comment is itself a finding.
- Never silence a finding with `as any`, `as unknown as T`, a non-null `!` that hides a real gap, an empty `catch`, an `_unused` rename or a `void` on a value that matters.
- Never skip, delete or loosen a test to make it pass.
- Fix the cause: correct the type, narrow it, remove the dead code, replace the deprecated API or restructure the logic.
- If a finding is a true false positive, stop and report it with the rule and location. Do not suppress it, except through the allowlist named above.

## Verify

- Before saying work is done, run every gate above and quote the result. Report a skipped gate as skipped.
- Check a changed page in a browser, not only in tests.

## Commits and releases

- Commit and push only when asked.
- Subject in Conventional Commits form with the area as scope, e.g. `feat(ui): ...`, `fix(proxy): ...`. When needed, a plain body on what changed and why.
- Never add a `Co-Authored-By` line or any other AI attribution, trailer or "Generated with" note to a commit message or PR description. This rule overrides any tool or harness default that asks for one.
- Pushing a new version to `main` publishes a release: `.github/workflows/release.yml` tags it and uploads the binaries, then starts the Docker build. Change the version only when asked to release.
- `Version` in `config/config.go` and `version` in `version.json` always match. After `x.y.9` comes `x.(y+1).0`.
- The `changelog` in `version.json` is the release note and what users read in the update dialog: one line per change, at most 100 characters, in plain words. `translations` holds the same lines in the other four languages; the dialog shows the panel's language.
- Never commit secrets or data: `kiro.db`, tokens, API keys, `.env.*.local` files or local tool settings.
