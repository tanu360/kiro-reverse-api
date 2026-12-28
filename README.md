<div align="center">

<img src="screenshots/logo.png" alt="Kiro Proxy" width="180" />

# Kiro Proxy

#### Local proxy that converts Kiro accounts into OpenAI / Anthropic compatible endpoints.

<p>
  <a href="https://go.dev/"><img alt="Go" src="https://img.shields.io/badge/Go-1.25+-00ADD8?style=for-the-badge&logo=go&logoColor=white" /></a>
  <a href="https://www.docker.com/"><img alt="Docker" src="https://img.shields.io/badge/Docker-Ready-2496ED?style=for-the-badge&logo=docker&logoColor=white" /></a>
  <a href="https://www.sqlite.org/"><img alt="SQLite" src="https://img.shields.io/badge/SQLite-kiro.db-003B57?style=for-the-badge&logo=sqlite&logoColor=white" /></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/License-MIT-22C55E?style=for-the-badge" /></a>
</p>

<p>
  <a href="#-overview">Overview</a> •
  <a href="#-preview">Preview</a> •
  <a href="#-features">Features</a> •
  <a href="#-quick-start">Quick&nbsp;Start</a> •
  <a href="#-configuration">Configuration</a> •
  <a href="#-usage">Usage</a> •
  <a href="#-thinking-mode">Thinking&nbsp;Mode</a> •
  <a href="#-outbound-proxy">Outbound&nbsp;Proxy</a> •
  <a href="#-safety">Safety</a>
</p>

[English](README.md) • [简体中文](README_CN.md) • [日本語](README_JA.md) • [Português (Brasil)](README_PT-BR.md) • [Tiếng Việt](README_VI.md)

</div>

---

## 🌟 Overview

**Kiro Proxy** is a small Go service that turns one or more authorized **Kiro** accounts into a local API endpoint that speaks the **OpenAI** and **Anthropic** wire formats:

1. Pools multiple Kiro accounts and load-balances requests with round-robin, weights or priorities, and session affinity.
2. Translates Anthropic `/v1/messages`, OpenAI `/v1/chat/completions`, and OpenAI `/v1/responses` calls to and from Kiro upstream, including tools, thinking, reasoning effort, and web search.
3. Refreshes access tokens automatically and streams Server-Sent Events end-to-end, with keepalives and failover.
4. Ships with a React admin panel, embedded in the binary, for account management, live observability, and request audit, in English, 简体中文, 日本語, Tiếng Việt, and Português (Brasil). A user panel lets each API key's holder check that key's own usage.

> [!IMPORTANT]
> Single-binary local proxy. **Not** a hosted service, **not** affiliated with Amazon, AWS, or Kiro. You must own or be authorized to use every account you add to the pool.

If this project helps you, a Star would mean a lot.

---

## 🖼 Preview

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="screenshots/en/overview-dark.webp">
    <img alt="Overview" src="screenshots/en/overview-light.webp" width="100%">
  </picture>
  <br><sub><b>Overview</b> — live traffic, credits and errors across accounts</sub>
</p>

<p align="center">📸 <a href="docs/SCREENSHOTS.md"><b>More screenshots</b></a> — accounts, requests, API, backups, settings and the user panel</p>

## ✨ Features

### 🛰 API surface

- Anthropic `/v1/messages` with native tool use and streaming, plus `/v1/messages/count_tokens`.
- OpenAI `/v1/chat/completions` with full tool-call shape parity.
- OpenAI `/v1/responses` with `previous_response_id` chaining and stored response retrieval.
- Codex remote compaction: `/v1/responses` answers a `compaction_trigger` with one `compaction` item that holds a summary of the conversation, and reads that item back on later turns. The summary is encoded in the item, not encrypted.
- Codex-ready model list at `/v1/codex/models`, next to the standard `/v1/models`.
- SSE streaming for every endpoint, with mid-stream account failover on transient upstream errors and a keepalive every 15 seconds while the upstream is silent (long reasoning, held tool arguments).
- Anthropic's `web_search` server tool and OpenAI's hosted `web_search` tool run through Kiro's own web search: `/v1/messages` returns search result blocks, `/v1/responses` returns `web_search_call` items, and both OpenAI APIs mark the results an answer cites as `url_citation` annotations. On `/v1/chat/completions`, `web_search_options` turns on the same search as `tools: [{"type": "web_search"}]`: `search_context_size` keeps 3 (`low`), 5 (`medium`, the default) or 10 (`high`) results per search, `user_location` is given to the model to put in its queries when the place matters, and anything else in it is ignored.
- Anthropic server tools that Kiro cannot run (`advisor`, `web_fetch`, `code_execution`, tool search, `mcp_toolset`) are left out of the tools the model sees, and a `tool_choice` that names one gets a 400. `tool_addition` and `tool_removal` blocks in system messages change the tool list during a conversation.
- Reasoning effort: OpenAI `reasoning_effort` and Claude `output_config.effort` (`low` to `max`) reach models that support effort levels. OpenAI's also turns thinking on, and `minimal` and `none` turn it off.
- Structured output: OpenAI `response_format` (`json_object`, `json_schema`), Claude `output_config.format` and Responses `text.format` return bare JSON, checked against the schema (see [Structured Output](#-structured-output)).
- Thinking signatures: on `/v1/messages`, a thinking block carries the `signature` Kiro sends (`signature_delta` when streaming), and `redacted_thinking` blocks pass through.
- Tool-call rescue: tool calls that Kiro leaks into the answer as markup are turned back into real tool calls (switch off with `KIRO_TOOL_MARKUP_RESCUE=off`).
- Long tool calls stream while the model writes them, on all three APIs: after the first 256 bytes of a call's arguments, the rest arrives as Kiro sends it. Shorter calls, forced tool choice and turns with hosted web search still get each call whole.
- Request body decompression (gzip/deflate) for clients that pre-compress payloads.

### 🧰 Request handling

- **Auto-continue** (opt-in): when an answer stops at Kiro's ~8192-token output cap without a tool call, the proxy asks Kiro to continue and appends the rest, up to 10 times.
- **Refusal fallback** (opt-in): when the requested model refuses a turn, the proxy asks a model you choose once instead, but only before any of the reply reached the client. The reply and the request log name the model that answered, `X-Refused-Model` names the one that refused (a streamed Messages reply has sent its headers by then), and both turns are billed. A turn refused for a dangerous subject, such as biological weapons, is never asked again. Set it in **Settings → Refusal fallback**.
- **Structured tool history**: earlier tool calls and results reach the model as real tool calls, so long agent sessions keep calling tools; a rejected request is retried once as plain text.
- **System prompt filter**: replaces Claude Code's built-in system prompt with a compact one, strips environment noise (env vars, git status, recent commits), and applies your own line or regex rules in order.
- **Model mapping**: ordered, drag-to-reorder rules that send any client model name to a Kiro model ID; the first match wins. A model Kiro lists itself only follows a rule with its full name, so a substring rule such as `gpt-5` never redirects a native model.
- **Stream integrity**: rejects replies that end without a stop reason or metering event, with an opt-in lenient mode for IdC and Enterprise accounts that send neither.
- **Runaway replies** (off by default): with **Settings → Stream integrity → Stop replies that repeat themselves** on, a reply that writes the same word or line over and over, for 8 KB and at least 100 times in a row, ends as if it had reached its output limit, and the call to Kiro is stopped. The request log shows it as "Repeated itself". Tool calls are never cut.
- **Endpoint choice**: pick a Kiro endpoint or let the proxy choose by availability, with optional fallback to the others.
- **Kiro's newer chat API**: Kiro is moving some accounts to CreateResponse (`/v1/responses` on `runtime.{region}.kiro.dev`), and those accounts get HTTP 429 `USER_REQUEST_RATE_EXCEEDED` from the older API even with credits left. Like the Kiro IDE, the proxy reads each account's flag from Kiro (kept 15 minutes, and read again at once when the older API answers with that 429) and sends the account's chat to the API Kiro picked. **Settings → Kiro endpoint → Chat API** (`chatApi` in the config: `auto`, `responses` or `legacy`) can send every account to one API instead. Kiro API keys always use the Kiro CLI runtime.
- **Image resizing** (on by default): an image wider or taller than 1568 px, or larger than 400 KB, is scaled down and re-encoded before it goes to Kiro. Both limits are settings.
- **Content Kiro cannot read** (a `container_upload` block, audio, a file sent by ID or URL) becomes a short note in the conversation, so the model can say that it did not see it. A request with nothing else in it gets HTTP 400 naming the block.
- **Response headers**: up to 20 custom headers on every API response, streams and errors included. Values can use `{request_id}`, `{model}`, `{account_id}`, `{key_id}` and `{client_ip}`; `{request_id}` is the Trace ID in the request log.

### 👥 Account pool

- Multiple Kiro accounts with four routing modes. **Least busy** (default): each new request goes to the account with the fewest requests running for its weight, so long replies do not pile up on one account; equally free accounts take turns by weight, and an ongoing conversation stays on its account. **Weighted**: round-robin per model with a per-account weight (an account with weight N takes about N times as many new requests). **Priority**: each new request goes to the account with the highest priority number (0–999) that can serve it; the next one takes over while it cools down, runs out of credits, is disabled, or lacks the model. Every account starts at 0, so raising one account's number puts it first; accounts with the same number follow the list order. **Reset first**: each new request goes to the account whose credits reset soonest, among the accounts with credits left, so credits that would expire at the reset are used first; among accounts that reset on the same day, the one with the most credits left goes first. An account that has used its plan credits but still has bonus credits counts from the day its first bonus expires, so plan credits that reset sooner go first. Accounts with no credits left come last and serve only when over-usage is allowed.
- Session affinity (**Keep conversations on one account**): follow-up turns return to the account that answered the previous turn and already holds the prompt cache; new conversations still follow the routing mode. In priority mode the priority comes first: as soon as a higher-priority account is free again, the next turn of an ongoing conversation goes to it, while an account with the same priority never takes a conversation away. In reset-first mode a turn moves only to an account whose credits reset on an earlier day. Turn it off to route every request by the routing mode.
- **Credit limit** per account (account details): the most plan credits the account may use before they reset. At the limit it gets no more requests until the credits reset or you change the limit, even with over-usage on. It shows as **At credit limit** and is never disabled or banned. Exports, backups and a new sign-in keep the limit.
- **Bonus credits** (account details): extra credits Kiro grants beside the plan, such as the trial credits of a first upgrade, with what each has used and when it expires. An account whose plan credits are used up keeps getting requests while an active bonus has credits left, and a gift icon in the account list shows how many are left.
- Optional limit of 1 to 1000 requests per minute per account: an account at the limit is skipped, and when every account is at it, clients get HTTP 429. A try that never reached Kiro (a proxy or connection failure) does not count toward it. The Accounts page shows each account's live requests per minute and requests today.
- Credit forecast: from each account's credit spend over the last 7 days, its details show when its credits run out at that rate and how many will be left unused at the reset. The Accounts list flags an account that runs out before its credits reset. Bonus credits count as credits left, but only plan credits count as left unused at the reset, since bonus credits do not reset.
- **Self-heal** (on by default): when no account can serve, the proxy lifts the auth bans and error cooldowns it set by itself and tries again, at most once every 5 minutes and 5 times in a row without a successful request (both adjustable). Kiro suspensions (a 403 "locked your account" counts as one), accounts you turned off and quota cooldowns are never lifted.
- Automatic OAuth token refresh ahead of expiry, safe under concurrent requests; account cooldowns survive restarts.
- Background refresh of usage and soon-to-expire tokens every 30 minutes by default. Pick 5 minutes to 24 hours, or Off to refresh only on demand; tokens still renew when a request needs one.
- Signing in or importing a stored account again updates it instead of adding a copy. A stored Kiro API key added again is refused with HTTP 409 (already added), unless it comes with notes, tags or a credit limit and the same region, as an export imported back into the same backend does: then its tags join the stored account's and empty notes, nickname and credit limit are filled. Copies left from earlier versions (same refresh token, Kiro API key, user ID, or email and sign-in method) show in a notice on the Accounts page; **Review** merges each group into one account after a backup, keeping its requests, summed counters, notes and tags, and a copy's own proxy when the kept account has none.
- **Sign in again** in every account menu replaces an account's login in place and keeps its ID, settings, notes, tags and statistics. It lifts a ban, but an account you switched off stays off. When the new sign-in is a different user, the proxy asks before it replaces the identity. A sign-in that belongs to another account in the pool is refused with HTTP 409 (`relogin_other_account`) and no confirmation: this account stays as it was, and the panel names the other account and says whether it took the new tokens.
- Notes (up to 2000 characters) and up to 10 tags (24 characters each) per account. Search matches them, tags work in the Tag filter and in batch actions, and export and import keep both.
- Auth methods: AWS Builder ID, IAM Identity Center (Enterprise SSO), Microsoft SSO (Entra ID), SSO token, Kiro IDE local cache, credentials JSON, Kiro web cookie, and headless Kiro API keys (`ksk_…`). In **Add account**, each sign-in link has an open icon and a copy icon.
- Per account: its own outbound proxy, device (machine) ID, pinned Kiro profile, model list refresh, connection test, and the real Kiro overage switch.
- Optional overage: accounts keep serving after their credits run out.
- Per-account import / export and bulk operations.

### 🛡 Admin panel

- React single-page app embedded in the binary; no separate web server to run.
- Overview dashboard that updates live: four KPI cards (accounts, plan credits, and requests and failures in the last hour), traffic over the last hour, 6 hours, 24 hours or lifetime as stacked bars, a list of accounts that need attention, traffic by account, a model-mix donut, and the most active accounts. The **Plan credits** card splits Kiro credit use into the part used through the proxy and the part used outside it. Click a series in a chart's legend to hide or show it; the axis rescales to what is left.
- Accounts with status tabs and counts, filters (plan, auth, region, enabled, tag), search over email, nickname, notes and tags, sorting, batch actions (on one page or on every account that matches), a detail view, connection tests, live requests per minute and today, a duplicates review, and export. The detail view also shows the account's lifetime **cache hit** rate, weighted by tokens; where Kiro does not report cache counts it is an estimate. The server filters, sorts and pages the list, so it stays fast with thousands of accounts.
- Requests log with status tabs and counts, search (it also matches the full API key), sorting, a detail view with error categories, the Trace ID and a timeline of every upstream attempt (account, endpoint, duration, result, failover), masked API keys, and SQLite-backed history. Under each row's model, the log names the client that called: Claude Code, Codex, opencode, Cline, Roo Code or Kilo Code, else the Anthropic API, OpenAI API or OpenAI Responses. The proxy tells the client from the User-Agent and a few client headers, and never stores the User-Agent itself. The detail shows why the reply ended, the reasoning effort the client asked for and the level Kiro got, and the **Refused** tab lists the replies a model refused. Tokens show as one bar split into input, cache and output. A request's detail opens its conversation (the turns in order, the account each used, failovers and totals) and filters the log to it, and **Replay** runs a logged request again on an account and model you choose (see [Conversations and replay](#-conversations-and-replay)).
- API page with client API key management (optional custom key values, enable/disable, per-key token, credit and call limits, requests per minute, an expiry time, allowed models, account binding by account or tag, a routing mode per key, regenerate, usage reset), each key's use of its limits (amber from 75 %, red once a limit is used up), a **Usage by key** chart, and a syntax-highlighted client setup builder: request code for the Anthropic Messages, OpenAI Chat Completions and OpenAI Responses APIs in curl, Python, Node.js, Go, Java, PHP and C# (official SDK or plain HTTP, streaming or not) with a sample response, plus Claude Code and Codex setup.
- Settings for usage and background refresh, routing (mode, session affinity, per-account limit), auto-continue, tool history, image resizing, self-heal, thinking, model mappings, refusal fallback, prompt filter, stream integrity, endpoint, public link, upstream domain and region, outbound proxy, proxy pool, response headers, alerts, server log, admin password, two-factor sign-in, Prometheus metrics, log retention, and statistics reset; Backups with a schedule, upload, and one-click restore.
- Alerts to a webhook, Telegram, Discord, Slack or Feishu / Lark when credits run low, an account is banned, or no account can serve requests, and an optional daily usage summary (see [Alerts](#-alerts)).
- Command menu (<kbd>Ctrl</kbd>/<kbd>⌘</kbd> + <kbd>K</kbd>) for pages and actions, privacy mode that masks email addresses, and an update check that reads `version.json` from the repo's `main` branch.
- Self-update for binary installs: the update dialog downloads the new release for the server's platform, checks it against the release's `SHA256SUMS.txt`, and puts it in place of the running program. The old program stays next to it as `<name>.old`. **Restart to update** gives requests in progress up to 30 seconds to finish, then starts the new version, and sign-ins survive the restart. A server in a container, on a platform with no release build, or without write access to its own folder gets the steps to update by hand. The dialog lists what changed in the panel's language.
- **User panel** at `/user`, where the holder of an API key signs in with that key and sees only that key: its status, limits and settings, four KPI cards (requests, failed, credits, tokens) over 24 hours, 7 days, 30 days or lifetime, usage over time, usage by model and by client, recent requests with a detail view, the endpoints, and client setup (see [Managed API Keys](#-managed-api-keys)).
- Changing the admin password ends every other signed-in session.
- Two-factor sign-in with an authenticator app, with ten one-time recovery codes (see [Two-factor sign-in](#-two-factor-sign-in)).
- Light, dark, and system theme; five UI languages: English, 简体中文, 日本語, Tiếng Việt, and Português (Brasil).
- Works from phones to desktops.

### 🌐 Networking

- Outbound proxy support — SOCKS5, HTTP, or HTTPS, switched live without restart, with a per-account override. Saved proxy passwords show as `********`.
- Proxy pool: accounts without a proxy of their own each get one from a pool, with health checks, an on/off switch per proxy, a move to a healthy proxy after three failures in a row, and the global and account proxies checked as detected entries (see [Proxy pool](#-proxy-pool)).
- Upstream domain and region (**Settings → Upstream domain & region**): send calls to Kiro's own domain (the default: chat and web search on `runtime.{region}.kiro.dev`, usage, model and profile calls on `management.{region}.kiro.dev`) or to AWS (`q.{region}.amazonaws.com`), with automatic fallback to the other domain when the chosen one cannot be reached or answers with a server error (**Settings → Kiro endpoint → Fall back to other endpoints**, on by default), and override, for every account, the API region (`us-east-1` or `eu-central-1`) or the region Builder ID and IAM Identity Center tokens are refreshed in. A region that does not match an account makes its requests fail, but never bans the account.
- Configurable thinking-mode suffix and Anthropic `thinking` config passthrough.
- Public link: one switch puts the admin panel and the API on a public HTTPS address such as `https://kiro-proxy.tail1234.ts.net` through Tailscale Funnel, with no port forwarding (see [Public link](#-public-link)).

### 🧩 Storage

- Single-file SQLite (`modernc.org/sqlite`) database at `kiro.db`, in WAL mode: admin pages read beside the writer, so they never hold up request logging. A clean stop folds the `kiro.db-wal` file back into `kiro.db`; while the server runs, copy `kiro.db-wal` along with it.
- Final request rows, plus a rollup of the rows that log retention removed, are the source of truth for dashboard request, token, credit, success, and failed totals.
- Log retention: request and error log rows older than 90 days (1 to 365, or 0 to keep them forever) are deleted in small batches, two minutes after start and then daily.
- 30-day retention on stored responses, asynchronous writes off the request hot path.
- Request bodies kept 30 days for replay: up to 2 MiB each, compressed, the client's key masked, 256 MiB in all (the oldest go first).

---

## ⚙️ Requirements

| Component | Version              |
| --------- | -------------------- |
| Go        | 1.25 +               |
| Node.js   | 22 + with pnpm (only to build the admin UI from source) |
| OS        | Linux / macOS / Windows |
| Container | Docker 24+ optional  |
| Storage   | Local volume on disk |

---

## 🚀 Quick Start

### 🐳 Docker Compose (recommended)

```bash
git clone https://github.com/tanu360/kiro-reverse-api.git
cd kiro-reverse-api
docker-compose up -d
```

### 🐳 Docker Run

```bash
docker run -d \
  --name kiro-proxy \
  -p 8080:8080 \
  -e ADMIN_PASSWORD=your_secure_password \
  -v /path/to/kiro-proxy-state:/app/state \
  --restart unless-stopped \
  ghcr.io/tanu360/kiro-reverse-api:latest
```

### 📦 Download a binary

Every [release](https://github.com/tanu360/kiro-reverse-api/releases) ships a ready-to-run binary for Linux, macOS and Windows on x64 and arm64, with the admin UI built in. You need no Go, Node.js or Docker.

```bash
# Swap linux-x64 for your platform: linux-arm64, macos-apple-silicon or macos-intel
curl -LO https://github.com/tanu360/kiro-reverse-api/releases/latest/download/kiro-proxy-linux-x64.tar.gz
tar -xzf kiro-proxy-linux-x64.tar.gz
cd kiro-proxy-linux-x64
./kiro-proxy
```

On Windows, download `kiro-proxy-windows-x64.zip` (or `kiro-proxy-windows-arm64.zip`), extract it and run `kiro-proxy.exe` from a terminal. The database is created in the current folder; set `DATA_DIR` to keep it somewhere else. The server listens on `127.0.0.1:8080`: set `PORT` when 8080 is taken, and `LISTEN_HOST=0.0.0.0` to accept other machines. `SHA256SUMS.txt` on the release lists every archive's checksum: check a download with `sha256sum -c SHA256SUMS.txt --ignore-missing` (macOS: `shasum -a 256 -c SHA256SUMS.txt --ignore-missing`). The binaries are not signed: if macOS refuses to open `kiro-proxy`, run `xattr -d com.apple.quarantine kiro-proxy`, and Windows SmartScreen may ask before the first run. Later releases install from the update dialog in the admin panel, so you do not need to download them by hand.

### 🛠 Build from source

```bash
git clone https://github.com/tanu360/kiro-reverse-api.git
cd kiro-reverse-api
cd ui && pnpm install && pnpm build && cd ..
go build -o kiro-proxy .
./kiro-proxy
```

The admin UI needs Node.js 22+ and pnpm to build. `go build` embeds whatever is in `ui/dist`: without the UI build, `/` shows a "UI not built" page while the API keeps working. The Docker image builds both.

### 🎨 Admin UI development

Run these from `ui/`:

| Command         | What it does                                                                    |
| --------------- | ------------------------------------------------------------------------------- |
| `pnpm dev`      | Dev server on `http://localhost:5173/`; proxies `/admin/api`, `/user/api` and `/v1` to `127.0.0.1:8080` |
| `pnpm dev:mock` | Dev server with mock data and no backend. The sign-in page shows the 8-digit first-run password, as a new install does, and `/user/login` lists demo API keys |
| `pnpm test`     | Unit and component tests (Vitest)                                               |
| `pnpm test:timings` | Runs the unit tests and records each file's time, which CI uses to split them into even shards |
| `pnpm test:e2e` | Browser smoke tests against mock mode (Playwright)                              |

> [!TIP]
> `kiro.db` is auto-created on first launch. Set `DATA_DIR` to store it somewhere else; Docker uses `/app/state`. Set `ADMIN_PASSWORD` to choose the admin password. Otherwise, the first launch generates a random 8-digit password, saves it, and prints it once in the startup logs. The login page shows it until the first successful sign-in. Docker users can read it with `docker compose logs kiro-proxy`. Restarts retain the saved password. An unclaimed 48-character password from an older version is replaced once with an 8-digit password; passwords already used to sign in or explicitly configured are preserved.

---

Request bodies are limited to 32 MiB, both on the wire and after each decompression layer. Up to three encoding layers are accepted. Oversized requests return HTTP 413. At most eight compressed bodies are decompressed at once; further compressed requests wait their turn, and uncompressed requests never wait. Body reads have a 30-second deadline.

Admin password authentication allows five failed attempts per client per minute, across sign-in and `X-Admin-Password` requests; an IPv4 address or an IPv6 /64 counts as one client. After 30 failures in a minute across all clients, each client drops to one attempt per minute for the rest of that minute, which slows distributed guessing without locking anyone out. Further attempts return HTTP 429 with `Retry-After`; existing session tokens continue working. Forwarded IP headers are not trusted, so clients behind the same reverse proxy share its IP budget. Successful password checks do not consume the failure budget. Backup restores preserve an active `ADMIN_PASSWORD` override.

## 🔧 Configuration

| Variable         | Purpose                                   | Default            |
| ---------------- | ----------------------------------------- | ------------------ |
| `DATA_DIR`        | Directory for `kiro.db`                   | `.`                |
| `ADMIN_PASSWORD` | Admin panel password (overrides config)   | —                  |
| `LISTEN_HOST`    | Address to listen on. The default accepts this machine only; set `0.0.0.0` to accept other machines. The Docker image sets `0.0.0.0` | `127.0.0.1` |
| `PORT`           | Port to listen on, 1–65535 (overrides config). An invalid value is ignored with a warning at startup. In Docker, change the host side of the port mapping instead | `8080` |
| `KIRO_TOOL_MARKUP_RESCUE` | Set `off` to stop turning tool-call markup that Kiro leaks into answer text back into tool calls | on |
| `LOG_LEVEL`      | Log level: `debug`, `info`, `warn`, or `error` (overrides config) | `info` |
| `ADMIN_RESET_2FA` | Set to `1` to turn admin two-factor sign-in off at start, if you lost the app and the recovery codes. Remove it afterwards: while it is set, each start turns it off again | — |
| `KIRO_TUNNEL_BIN` | Public-link helper to run instead of downloading it. The Docker image sets it | — |

> [!WARNING]
> `kiro.db` holds OAuth tokens and admin credentials. Treat it as secret — keep it out of git, screenshots, and chat threads. Mount the database directory as a private volume.

---

## 🕹 Usage

Open `http://localhost:8080`, log in, add accounts, then call the API:

```bash
# Anthropic — Claude
curl http://localhost:8080/v1/messages \
  -H "Content-Type: application/json" \
  -H "anthropic-version: 2023-06-01" \
  -d '{"model":"claude-sonnet-4.5","max_tokens":1024,"messages":[{"role":"user","content":"Hello!"}]}'

# OpenAI — Chat Completions
curl http://localhost:8080/v1/chat/completions \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer any" \
  -d '{"model":"claude-sonnet-4.5","messages":[{"role":"user","content":"Hello!"}]}'

# OpenAI — Responses
curl http://localhost:8080/v1/responses \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer any" \
  -d '{"model":"claude-sonnet-4.5","input":"Hello!"}'
```

A free account serves only `claude-sonnet-4.5` and `claude-haiku-4.5` of the Claude models, so the models Claude Code and Codex ask for by default get a 404 on it. Point the client at a model your accounts list (`ANTHROPIC_MODEL` and `ANTHROPIC_DEFAULT_*_MODEL` in Claude Code, `model` in Codex), or add a rule in **Settings → Model mapping**, such as `claude-opus` to `claude-sonnet-4.5`. The proxy starts without mappings.

For Codex, save `/v1/codex/models` to a file and set `model_catalog_json` to its path in `~/.codex/config.toml`; without it Codex has no `apply_patch` tool.

Codex compacts long sessions on its own side by default. To let the proxy do it, for automatic compaction and `/compact`, add `capabilities = { remote_compaction = "v2" }` to the provider in `~/.codex/config.toml` (Codex 0.162 or newer).

### 📌 Endpoints at a glance

| Method   | Path                            | What it does                                  |
| -------- | ------------------------------- | --------------------------------------------- |
| `POST`   | `/v1/messages`                  | Anthropic-format Claude completions           |
| `POST`   | `/v1/messages/count_tokens`     | Anthropic-format token count                  |
| `POST`   | `/v1/chat/completions`          | OpenAI-format chat completions                |
| `POST`   | `/v1/responses`                 | OpenAI Responses API (stored + chained)       |
| `GET`    | `/v1/responses/{id}`            | Retrieve a previously stored response         |
| `DELETE` | `/v1/responses/{id}`            | Delete a stored response                      |
| `GET`    | `/v1/models`                    | List available models                         |
| `GET`    | `/v1/codex/models`              | Model list in the Codex CLI format            |
| `GET`    | `/v1/stats`                     | Aggregate proxy usage statistics              |
| `GET`    | `/v1/requests/{id}`             | What one request cost, by its request ID (see [Cost of one request](#-cost-of-one-request)) |
| `GET`    | `/metrics`                      | Prometheus metrics, off by default, with a bearer token (see [Prometheus metrics](#-prometheus-metrics)) |
| `GET`    | `/health`                       | Health check                                  |
| `GET`    | `/user`                         | User panel, where an API key's holder signs in with the key on `/user/login` and checks its usage |
| `GET`    | `/`                             | Web admin panel (embedded SPA; page links such as `/accounts` open the app, old `/admin/*` links redirect, and a client that does not ask for HTML gets the health check) |

### 🧾 Cost of one request

A client or a billing gateway such as LiteLLM can read what a single request cost:

1. In **Settings → Response headers**, add a header such as `X-Request-Id` with the value `{request_id}`. Every reply then carries the request's ID, the Trace ID of the request log.
2. After the reply ends, call `GET /v1/requests/{id}` with the API key that made the request:

```bash
curl http://localhost:8080/v1/requests/req_0123456789abcdef01234567 -H "Authorization: Bearer sk-..."
```

The answer holds `credits`, `status`, `success`, `model`, `inTokens`, `outTokens`, the cache tokens, `tries` (upstream attempts) and, when the refusal fallback answered, `refusedModel`. `credits` is all Kiro reported for the request, over web search rounds, auto-continue and a refused first model.

- `"state": "running"` with HTTP 202: the reply is not finished, so nothing is known yet.
- `"state": "done"` with `"creditsPending": true`: the proxy cut the reply at a limit, and Kiro may still bill it within a few seconds. Ask again.
- HTTP 404: no request with this ID is in the log. It is unknown, belongs to another key, or was removed by log retention.

A key reads only its own requests, also when it is turned off, expired or at a limit. `GET /admin/api/observe/requests/{id}` with admin sign-in reads any request, with its account and attempts. With **Require an API key** off, requests belong to no key, so only the admin call finds them.

---

## 🔑 Managed API Keys

Require API keys from the **API** page (**API access → Require an API key**). You can create multiple client keys with independent limits:

- Leave **Custom key (optional)** blank to auto-generate a secure `sk-...` key, or enter your own key value.
- Lists and request logs show masked keys such as `sk-clb****e4yo`; the full key remains stored for authentication and copying from key detail.
- Token and credit quota checks use exact raw values. Rounded or compact UI labels are display-only.
- A token, credit or call limit of `0` means unlimited for that dimension.
- **Call limit** counts successful calls only; failed requests, `/v1/models` and `count_tokens` do not count. A key that used all its calls gets HTTP 429 until you raise the limit or reset usage.
- **Accounts → Only selected accounts** binds a key to some accounts, picked one by one or by tag: every account that carries one of the key's tags joins the picked ones, an account tagged later too. Its requests use only those accounts, never another one (HTTP 503 when none of them is available, with a message of its own when the key's tags match no account), and its model list shows only the models they serve.
- **Routing mode** gives a key its own routing mode over its accounts (weighted, priority, reset first or least busy), or follows **Settings**. Cooldowns, bans, the model check and the per-account limit apply as usual. A key with its own accounts or routing mode keeps its own conversation bindings, so another key that sends the same conversation never moves it.
- **Requests per minute** caps the requests a key may start in a sliding minute (`0` means unlimited). Every request to `/v1/messages`, `/v1/chat/completions` and `/v1/responses` counts, one that fails too; `/v1/models` and `count_tokens` do not. Over the limit, clients get HTTP 429 with `Retry-After` set to the seconds until a request can start again, as with the per-account limit.
- **Expires** stops a key at a time you pick in your local time (it is stored as a Unix time). From then on its clients get HTTP 401 `API key expired at … UTC`, a response that is already streaming still finishes, and the API page shows the key as **Expired**. Clear the time to let the key work again.
- **Allowed models** limits a key to some models. It checks the model a request resolves to after the thinking suffix and model mappings, ignoring case, not the name the client sent: `claude-haiku-4-5`, `claude-haiku-4.5-thinking` and a mapping that points to `claude-haiku-4.5` all count as `claude-haiku-4.5`, and no alias reaches a model the list leaves out. Other models get HTTP 403 (`permission_error` on the Anthropic API, code `model_not_allowed` on the OpenAI APIs), and `/v1/models` lists only the allowed models.
- **Regenerate key** gives a key a new value, and the old value stops working at once. The name, limits, accounts and usage stay.
- **Usage by key** charts each key's requests, tokens and credits over 24 hours, 7 days, 30 days or lifetime, split into succeeded and failed, with separate rows for requests without a key, invalid keys and deleted keys.
- Key holders sign in at `/user/login` with their own API key. On `/user` they see that key's status, limits and settings, its usage over time, by model and by client, its recent requests with their details, the endpoints, and client setup. They never see accounts, other keys, upstream error messages or request bodies.
- Every key can sign in there, even one that is turned off, expired or at a limit, and the page says why its requests are refused. With **Require an API key** off, calls to the server's own address count for no key, and the page says so. A sign-in lasts 12 hours, or 30 days with **Stay signed in**, survives a server restart, and ends when the key is deleted or regenerated.
- When you create a key, the API page shows the usage page link to give its holder: the public link while it is live, else the address the admin panel is open on.

---

## 📊 Stats Semantics

The Overview page and the Accounts page intentionally answer different questions:

- **Accounts** card: the configured Kiro accounts right now, by health (available, attention, banned, disabled).
- **Plan credits** card: this month's Kiro server quota fields, summed over all accounts (`usage_current / usage_limit`). Its bar splits the used credits into **Proxy** (credits of requests sent through this proxy) and **Outside** (the rest), next to what is **Left**.
- **Requests** and **Failed** cards: finished proxy requests in the last hour, compared with the hour before.
- **Accounts** page: the counters saved on each account record (`requestCount`, `totalTokens`, `totalCredits`).
- **Log retention**: before old rows are deleted, their totals go into a rollup, so the **Plan credits** card, the model mix and `/v1/stats` keep counting them. Each pruned day also keeps its daily totals, so Usage by key and the Overview traffic chart still show it under 7 days, 30 days and All time. The Requests page shows only the rows kept.

If an old or deleted account still has rows in `requests`, its credits still count toward **Proxy**. **Proxy** can then be too high and **Outside** too low. Use **Settings → Danger zone → Reset statistics** or a one-time DB cleanup if you want historical request rows cleared.

Token labels may display compactly (`54.5M`, `476.5K`), but backend math and quota checks use raw numbers.

---

## 🧠 Thinking Mode

Append a suffix (default `-thinking`) to the model name to enable reasoning, e.g. `claude-sonnet-4.5-thinking`.

Claude-compatible requests that include a top-level `thinking` config also enable the mode automatically:

```json
{ "type": "enabled", "budget_tokens": 2048 }
{ "type": "adaptive" }
```

OpenAI `reasoning_effort` works too: `low`, `medium`, `high`, `xhigh`, or `max` turns thinking on and is passed to models that support effort levels, and `minimal` or `none` turns it off. Claude `output_config.effort` only sets the level; the `thinking` field turns thinking on or off.

On `/v1/messages` with the default thinking-block output, a thinking block carries the `signature` Kiro sends (`signature_delta` when streaming), and `redacted_thinking` blocks pass through. Kiro does not always send either. With thinking on, thinking blocks a client sends back go to Kiro as reasoning, never as text, following Anthropic's rules on which turns keep them: Claude 5 models refuse to answer when earlier reasoning appears as text in the conversation. A thinking block goes back only with its signature; one without a signature is dropped. Kiro's newer chat API (CreateResponse) takes every signed and `redacted_thinking` block. The older one takes a message's reasoning only when the message has a single block. If Kiro rejects the reasoning, the request is sent once more without it.

Output format is configured in **Settings → Thinking** in the admin panel.

---

## 🧾 Structured Output

Kiro has no JSON mode, so the proxy asks the model for JSON, strips code fences, checks the answer against the schema, and retries once on the same account when it does not match.

| API              | Field                                                          |
| ---------------- | -------------------------------------------------------------- |
| Chat Completions | `response_format`: `json_object` or `json_schema`              |
| Messages         | `output_config.format` (or `output_format`): `json_schema`     |
| Responses        | `text.format`: `json_object` or `json_schema`                  |

On Chat and Messages, reasoning stays out of the answer: it arrives as `reasoning_content` or thinking blocks. A schema can be up to 32 KiB, and an unsupported format type returns HTTP 400. `count_tokens` includes the added JSON instruction.

---

## 🛰 Outbound Proxy

For users in restricted network regions, configure an outbound proxy in the admin panel under **Settings → Outbound proxy**.

| Type     | Example                       |
| -------- | ----------------------------- |
| SOCKS5   | `socks5://127.0.0.1:1080`     |
| HTTP     | `http://127.0.0.1:8888`       |
| HTTPS    | `https://proxy.example.com:443` |

> [!TIP]
> The setting takes effect immediately, no restart required. An account can also use its own proxy (account detail → **Account proxy**); leave it empty to use the global one. Saved passwords show as `********`; saving the masked value keeps the password. The server's own downloads from GitHub (a new release, the public link's helper) use the global proxy too.

An account's own proxy and the global proxy get 15 seconds to connect. When one fails, the request moves on to another account at once. When a request fails because no answer came from Kiro (a proxy failed, or Kiro could not be reached or did not answer in time), the client gets HTTP 503 with fixed text: `outbound proxy failed: <reason>` (for example `proxy refused the tunnel` or `connection timed out`), `upstream connection failed` or `upstream request timed out`. The text never shows the upstream URL or the proxy address; the server log and the request log keep the full error. A connection failure never bans an account: it only counts toward a short error cooldown.

### 🔁 Proxy pool

**Settings → Proxy pool** spreads accounts that have no proxy of their own over a list of up to 100 proxies (`http`, `https`, `socks5` or `socks5h`). Each account keeps the proxy it gets, and new accounts go to the healthy proxy with the fewest accounts. Health checks connect to Kiro's own host through each proxy, every 10 minutes by default, and token refreshes take the same route as the account's requests.

- **Three strikes.** A proxy leaves rotation, and its accounts move to a healthy one, only after three failed checks or connections in a row; one success resets the count. A request that fails at a proxy still retries at once on another route: only that account moves to another healthy proxy, and the proxy gains a strike. An automatically disabled proxy comes back as soon as a check passes. A proxy failure never bans an account or cools it down.
- **On/off switch.** Each proxy has its own switch. A proxy switched off is never used or checked, its accounts move at once, and no check switches it back on.
- **Detected proxies.** The global outbound proxy and accounts' own proxies show as detected entries, checked like pool proxies, with their failures counted. They are never shared with other accounts: one without a sign-in joins the pool only when you click **Add to pool**, and one with a sign-in cannot join.
- The card counts healthy, unhealthy (failing, still in rotation), auto-disabled and switched-off proxies.

The order is: the account's own proxy, the pool, the global proxy, then direct. When no pool proxy is healthy, requests get HTTP 503 `no healthy outbound proxy in the pool`, unless **Fall back when no proxy is healthy** is on: then they use the global proxy, or go direct when none is set.

---

## 🌍 Public Link

**Settings → Public link** puts this server, the admin panel and the API, on a public HTTPS address through [Tailscale Funnel](https://tailscale.com/docs/features/tailscale-funnel). It works on Windows, macOS, Linux and Docker, with no port forwarding.

1. Turn on **Public HTTPS link**. The proxy downloads its Tailscale helper, `kiro-tunnel` (about 8 MB), from this version's GitHub release and checks it against a SHA-256 built into the proxy. The Docker image already carries the helper. If this version's helper cannot be downloaded (its release is still publishing, or GitHub is out of reach), the proxy runs the helper it downloaded for an earlier version and says so on the card; a build from source with none on disk takes the latest release's helper, checked against that release's `SHA256SUMS.txt`.
2. Select **Sign in to Tailscale** and sign in with a free Tailscale account. The server joins your tailnet as a device named `kiro-proxy`; **Device name** changes it.
3. The first time, select **Turn on Funnel**. It turns on HTTPS and Funnel for your tailnet in one step.
4. The card shows the link, such as `https://kiro-proxy.tail1234.ts.net`, once it opens from the internet, which can take a few minutes. It stays the same after a restart.
5. Tailscale signs a device out after 180 days by default, and the link stops until you sign in again. The card shows the date and **Disable key expiry**, which opens this device's page in the Tailscale admin console: turn key expiry off there once, and the date goes away from the card.

Anyone with the link reaches the sign-in page and the API, and Funnel names appear in public certificate logs, so bots will find it. Through the link:

- Every client API call needs an API key, even with **Require an API key** off.
- The first-run password is never shown: set your own admin password first.
- The sign-in lockout counts each visitor's own address.

Turn on two-factor sign-in before you share the link. **Sign out of Tailscale** removes the device from your tailnet and forgets the sign-in, which is kept in `tailscale/` under `DATA_DIR`. Tailscale's log upload stays off. Funnel has limits of its own: only `*.ts.net` names, a bandwidth cap that Tailscale does not publish, and a free plan for personal use only.

---

## 🔐 Two-Factor Sign-In

**Settings → Two-factor sign-in** asks for a six-digit code from an authenticator app (Google Authenticator, 1Password, Aegis and the like) after the admin password.

- **Turn on** shows a QR code and the secret as text. A code from the app confirms it, and ten one-time recovery codes are shown once: keep them somewhere safe. Turning it on ends every other signed-in session.
- Sign-in then asks for the code after the password. A recovery code works in its place, once. Codes follow RFC 6238 (SHA-1, 30 seconds), accept one step of clock skew either way, and each code works only once. Wrong codes count against the same guess limit as wrong passwords.
- **Turn off** needs a current code or the admin password. **New recovery codes** replaces the old ones.
- Scripts that sent the password in `X-Admin-Password` get HTTP 401 `totp_required` while it is on: sign in with `POST /admin/api/session` and `{"password": "…", "code": "123456"}`, then send the token as `X-Admin-Token`.
- Locked out? Start the server once with `ADMIN_RESET_2FA=1`. It turns two-factor sign-in off and logs a warning; sign in with the password, then remove the variable. `ADMIN_PASSWORD` and the first-run password work as before.

The secret is stored like the admin password, in `kiro.db`; recovery codes only as SHA-256 hashes. Neither is ever logged.

---

## 📈 Prometheus Metrics

**Settings → Prometheus metrics** serves `GET /metrics` in the Prometheus text format. It is off by default; turning it on makes a bearer token, shown in the card with a ready `prometheus.yml` scrape job. Without the token the endpoint answers 401. While it is off, `/metrics` is a path the server does not have: a browser gets the panel's not-found page, a scraper a plain 404. **New token** replaces the token at once.

| Metric | Type | Labels |
| ------ | ---- | ------ |
| `kiro_requests_total` | counter | `outcome`, `status`, `model`, `account`, `api_key` |
| `kiro_tokens_total` | counter | `kind` (input, output, cache_read, cache_write), `model`, `account`, `api_key` |
| `kiro_credits_total` | counter | `model`, `account`, `api_key` |
| `kiro_request_duration_seconds` | histogram | `endpoint`, `outcome` |
| `kiro_upstream_errors_total` | counter | `category` (the request log's error types), `account` |
| `kiro_account_state`, `kiro_accounts` | gauge | `account`, `state` (active, cooldown, over_limit, banned, disabled) |
| `kiro_account_usage_ratio`, `kiro_account_requests_in_flight` | gauge | `account` |
| `kiro_proxy_state`, `kiro_proxy_failures`, `kiro_proxy_latency_seconds`, `kiro_proxies` | gauge | `proxy`, `kind` (pool, detected), `state` |
| `kiro_build_info`, `kiro_uptime_seconds` | gauge | `version` |

`account` is the account's email, `api_key` the client key's id (never the key). Counters start from zero when the server starts.

---

## 🧵 Conversations and Replay

Every routed request carries its conversation: the session affinity key, the same for every turn of one chat. A request's detail opens **Conversation**: the turns in order, the account and model each used, failovers, and totals of tokens, credits and time. **Show in the log** filters the Requests page to that conversation.

A request the model refused is marked **Refused by the model**, with the reason Kiro gives. The client gets the refusal in its own API's form: `stop_reason: "refusal"` with `stop_details` on `/v1/messages`, `finish_reason: "content_filter"` with `refusal` on `/v1/chat/completions`, and an `incomplete` response with a refusal part on `/v1/responses`. When Kiro says an account's access to the model is restricted, the request moves on to another account instead.

**Replay** runs a logged request again, without streaming, on an account and model you choose, and shows the answer. It is logged as a new request marked as a replay, and it spends that account's credits. Replay needs the request's body: the server keeps bodies for 30 days, up to 2 MiB each and 256 MiB in all, with the client's API key masked. Admin only.

---

## 🔔 Alerts

**Settings → Alerts** sends a message to a webhook, Telegram, Discord, Slack or Feishu / Lark channel (up to 20) when:

- an account's credit usage passes a threshold (default 80, 90 and 100 %): once per threshold, and again after its credits reset;
- the credit usage of all enabled, unbanned accounts passes a threshold, at most once per cooldown (default 60 minutes);
- an account is banned: Kiro suspends it or its sign-in stops working. One alert per ban: an account that self-heal or **Sign in again** lifted, banned again for the same reason with no request served in between, does not alert again;
- no enabled account has been able to serve requests for a minute;
- once a day, the **daily usage summary**: the requests, failures, credits and tokens of the 24 hours before it, the three busiest accounts and keys, and the accounts that need attention (banned, out of credits, or running out before their credits reset).

The daily summary is off until you switch it on. You pick its time in your local time; the server stores it in UTC (09:00 UTC by default), so in your time it moves by an hour when daylight saving time starts or ends. A server that was down at that time sends it when it starts again, up to 3 hours late, and never twice for one day. Its **Send test** sends the last 24 hours to every channel that is on, without counting as the day's summary.

Nothing is checked until a channel is on, and **Send test** tries a channel once. Alerts go through the global outbound proxy, except to a receiver on this machine or the local network (`localhost`, a name without a dot or ending in `.localhost`, `.local`, `.lan`, `.internal` or `.home.arpa`, or a loopback, private or link-local IP address), which they reach directly. A webhook gets a JSON POST with `event`, `severity`, `title`, `text`, `data` and `ts`, plus an `X-Kiro-Proxy-Event` header. With a signing secret, `X-Kiro-Proxy-Signature: sha256=<hex>` carries the HMAC-SHA256 of the body. A Feishu / Lark channel is a group's custom bot with **Signature verification** on: it needs the bot's webhook URL and signature secret, and gets each alert as a message card. Lark answers HTTP 200 even when it refuses a message, so its result shows the code it sent back; a refused signature means a wrong secret or a server clock more than an hour off. Saved URLs, tokens and secrets are never shown again.

---

## 🔐 Environment Variables

| Variable         | Description                              | Default            |
| ---------------- | ---------------------------------------- | ------------------ |
| `DATA_DIR`        | Directory for `kiro.db`                  | `.`                |
| `ADMIN_PASSWORD` | Admin panel password (overrides config)  | —                  |
| `LISTEN_HOST`    | Address to listen on. The default accepts this machine only; set `0.0.0.0` to accept other machines. The Docker image sets `0.0.0.0` | `127.0.0.1` |
| `PORT`           | Port to listen on, 1–65535 (overrides config). An invalid value is ignored with a warning at startup. In Docker, change the host side of the port mapping instead | `8080` |
| `KIRO_TOOL_MARKUP_RESCUE` | Set `off` to stop turning tool-call markup that Kiro leaks into answer text back into tool calls | on |
| `LOG_LEVEL`      | Log level: `debug`, `info`, `warn`, or `error` (overrides config) | `info` |
| `ADMIN_RESET_2FA` | Set to `1` to turn admin two-factor sign-in off at start, if you lost the app and the recovery codes. Remove it afterwards: while it is set, each start turns it off again | — |
| `KIRO_TUNNEL_BIN` | Public-link helper to run instead of downloading it. The Docker image sets it | — |

```diff
+ kiro.db                # local state — config, credentials, SQLite history, backup blobs
```

> [!CAUTION]
> Treat `kiro.db` as sensitive — it stores account tokens and admin credentials in plain text on disk.

---

## 🙏 Project Credits

This project is a continuation of [Quorinex/Kiro-Go](https://github.com/Quorinex/Kiro-Go). Due credit for the original work belongs to the original author; I am continuing and maintaining it forward.

The admin UI builds on open-source work from [Studio Admin](https://github.com/arhamkhnz/next-shadcn-admin-dashboard), [t3code](https://github.com/pingdotgg/t3code), [coss ui](https://github.com/cosscom/ui), [Bklit UI](https://github.com/bklit/bklit-ui) and [openstatus data-table-filters](https://github.com/openstatusHQ/data-table-filters). See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for their licenses.

---

## 🛡 Safety

- ✅ Use only with accounts you are **authorized** to operate.
- ❌ Do **not** use for bulk account scraping or terms-of-service evasion.
- ❌ Do **not** add CAPTCHA bypass, identity spoofing, or rate-limit evasion.
- 🔐 Keep `kiro.db` out of git, public backups, and screenshots.
- 🧯 If upstream returns persistent auth errors, the proxy fails fast — investigate before retrying.

> [!IMPORTANT]
> For educational and research purposes only. Not affiliated with Amazon, AWS, or Kiro. Users are responsible for complying with applicable terms of service and laws. Use at your own risk.

---

## 📄 License

[MIT](./LICENSE)

---

<div align="center">
<sub>Built with ❤️ in Go · If this saved you time, drop a ⭐ on the repo.</sub>
</div>
