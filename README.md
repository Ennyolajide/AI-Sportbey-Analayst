# AI-SportBet Analyst

Analyzes SportyBet (Nigeria) football betslips and builds new ones with Claude.

Paste a SportyBet share code and the app fetches every selection, scores it against the
bookmaker's own probabilities, asks Claude for a keep/drop verdict on each leg, and books
the recommended legs back on SportyBet as a fresh share code. It also keeps a local
catalogue of upcoming fixtures and markets so it can scout value picks, generate slips
with win probabilities, and build slips that land on a target price (10x, 20x, 50x).

## Features

- **Share-code analysis** with a written risk report, per-leg verdicts and an auto-booked
  recommended slip (`/#analyze=CODE` deep links straight to it).
- **Fixtures and markets** for major leagues, fetched on demand into SQLite with the full
  market catalogue per game, refreshed with one click.
- **AI scout** that picks value selections for a period, with risk level and reasoning.
- **Top picks** with risk and win-chance filters and one-click booking.
- **Targets**: slips engineered to hit 10x / 20x / 50x from the strongest legs.
- **Slip generator**: 15+ slips per period, each with an estimated win probability,
  built in a worker thread so the UI never blocks.
- **Admin panel**: every knob (leagues, markets, AI provider and model, booking limits,
  targets, login security) is editable at runtime.
- **AI providers**: Anthropic API or a headless Claude Code CLI session, switchable from
  the admin panel.

## Running

```bash
npm install
cp .env.example .env   # fill in ANTHROPIC_API_KEY, JWT_SECRET, admin credentials
npm run dev            # http://localhost:3000
```

Production build:

```bash
npm run build && npm start
```

Useful scripts:

| Script | Purpose |
|---|---|
| `npm run db:maintenance` | Checkpoint the WAL, prune stale outcomes, VACUUM. Run while the server is stopped. |
| `npm run ui:smoke` | Load `public/app.js` in a stub DOM to catch load-time errors. |

## Layout

```
src/index.ts              Fastify server and all routes
src/services/sportyBet.ts SportyBet share, booking, fixtures and market endpoints
src/services/fixtures.ts  Background refresh and market worker
src/services/db.ts        SQLite schema and queries (better-sqlite3, WAL)
src/services/settings.ts  Admin-editable settings schema
src/analysts/             Risk report, scout, slip/target builders, AI providers
src/workers/              Slip generation worker thread
public/                   Vanilla JS front end
scripts/                  Maintenance and smoke-test scripts
```

## Notes

Betting involves risk. The probabilities shown are derived from bookmaker odds and model
judgement; nothing here guarantees a win.
