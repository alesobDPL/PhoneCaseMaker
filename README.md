# PhoneCaseMaker

[Español](README.es.md)

A custom phone case storefront: upload an image, position it on a case, choose a model and finish, and check out with Stripe. This portfolio project focuses on payment correctness, server authorization, and a demo administration dashboard.

## Demo

Live demo: **[https://phonecase.alejandrosobarzo.cl](https://phonecase.alejandrosobarzo.cl)**

With `DEMO_MODE=true`, the home page displays the Stripe test card **4242 4242 4242 4242**. Use any future expiration date and any CVC in Stripe test mode.

Sign in through Kinde to complete checkout or open `/dashboard`; there is no shared administrator account. A signed-in demo visitor sees sample orders and their own paid orders, read-only. Only the administrator can update orders, and only paid, non-sample ones: sample orders are read-only for everyone, including the administrator. The seed creates eight paid sample orders for three fictional `@example.com` users; these are data fixtures, not login credentials.

## Screenshots

These 1280 × 800 captures are generated with `npm run screenshots` (requires PostgreSQL).

| Home | Upload |
| --- | --- |
| ![Home with demo banner](docs/assets/home.png) | ![Image upload dropzone](docs/assets/upload.png) |

| Design | Preview |
| --- | --- |
| ![Case configurator](docs/assets/design.png) | ![Checkout preview](docs/assets/preview.png) |

## Payment flow

```mermaid
flowchart TD
    A[Configured case + signed-in user] --> B[Server checkout: calculate cents and reuse only an unpaid order]
    B --> C[Stripe Checkout: card, USD / EUR / CLP, shipping to CL / US / DE]
    C -->|checkout.session.completed| D[POST /api/webhooks: verify signature]
    D --> E[Transaction: conditional unpaid-to-paid update]
    E -->|One row updated| F[Paid order + available addresses]
    E -->|Already paid| G[200: no changes]
    C -->|Browser redirect| H["/thank-you?orderId=..."]
    H --> I[Server verifies session and ownership]
    I --> J[Poll payment status every 2 seconds, up to 2 minutes]
    F --> J
    J --> K[Thank-you page: case, total and shipping summary]
```

The browser redirect and webhook can arrive in either order. The thank-you page waits for webhook confirmation; the redirect itself does not mark the order paid. If confirmation takes longer than two minutes, or the checks fail repeatedly, the page offers to check again.

## Engineering decisions

- **Idempotent payment processing:** a transaction runs `updateMany` with `{ id: orderId, isPaid: false }`. Only the delivery that updates one row creates and links addresses. Sequential retries and concurrent deliveries cannot create duplicate address sets. A session without shipping details still marks the order paid, without creating addresses.
- **Integer minor units:** `amountCents` is an integer and the server computes prices from the saved configuration with a price list per currency (USD, EUR and CLP) in `src/config/products.ts`; material and finish add fixed surcharges. CLP has no minor unit, so its amounts are whole pesos. Checkout uses inline `price_data` and reuses only an unpaid order of the same user and configuration with the same currency, amount and design; it also reuses that order's Stripe session while it is still open.
- **Webhook responses:** missing or invalid signature → `400`; missing metadata, unknown order, unpaid session, payment mismatch, duplicate delivery, or another event type → `200` without changes; unexpected processing errors → `500`, allowing Stripe to retry.
- **Server authorization:** dashboard reads and status writes check permissions on the server. The thank-you page asks a signed-out visitor to sign in without revealing whether the order exists, and shows the not-found screen for a missing order or another user's order. The payment-status action checks ownership and returns 404 for anonymous users, missing orders, or another user's order.
- **Demo dashboard.** Only the exact value `DEMO_MODE=true` enables demo access for signed-in visitors. Visitors have read-only access to paid sample orders and their own paid orders. The administrator sees all paid orders and can change the status of paid, non-sample orders. The dashboard shows revenue per currency over 7 and 30 days and order counts by status.
- **Data retention, dry run by default:** a daily Vercel Cron job (`/api/cron/retention`, protected by `CRON_SECRET`) removes unpaid orders and designs without any order after 30 days without activity, the files nothing references any more, and, after a review period, uploads the database does not know about. Paid orders, sample data and accounts are never deleted. Before deleting an order it asks Stripe and keeps it on any doubt. It only deletes in production with `RETENTION_MODE=delete` (loose uploads also need `RETENTION_ORPHANS=delete`); anything else is a simulation that records what it would delete.

## Stack

Next.js 15 App Router, React 18, TypeScript, Tailwind CSS and Radix UI; next-intl for Spanish and English; Prisma 5 with PostgreSQL; Kinde authentication; UploadThing image storage; Stripe 17 payments; TanStack Query for client queries. Tests use Vitest, Testcontainers and Playwright (Chromium). GitHub Actions runs CI with the Node version in `.nvmrc` (26). Vercel + Neon is the planned deployment target.

## Run locally

Requirements: Node 26, npm, and Docker for PostgreSQL and integration tests.

```sh
npm ci
docker run --name phonecasemaker-postgres -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=phonecasemaker -p 5432:5432 -d postgres:16-alpine
cp .env.example .env
npx prisma migrate deploy
npx prisma db seed
npm run dev
```

Open <http://localhost:3000>. On Windows PowerShell, use `npm.cmd` / `npx.cmd` and `Copy-Item .env.example .env`.

`.env.example` contains fictitious values. For real authentication, uploads and test checkout, fill `.env` with your Kinde application settings and callback URLs, UploadThing token, Stripe **test** secret key and webhook signing secret. Keep `NEXT_PUBLIC_SERVER_URL` and the Kinde site/redirect URLs aligned with your local origin. Set `ADMIN_USER_ID` to the administrator’s Kinde user ID (`sub`). When this ID is unset, `ADMIN_EMAIL` grants access only if the ID token contains a verified, matching email address (case-insensitive). Set `DEMO_MODE=true` to enable the demo banner and read-only visitor access to the dashboard. Stripe test mode depends on using test credentials.

The retention job reads `CRON_SECRET`, `RETENTION_MODE` and `RETENTION_ORPHANS`. Locally it always runs as a simulation; to trigger it, request `/api/cron/retention` with the header `Authorization: Bearer <CRON_SECRET>`.

Forward Stripe test events to `http://localhost:3000/api/webhooks` (for example with `stripe listen --forward-to localhost:3000/api/webhooks`) and set the resulting signing secret in `.env`. The relevant event is `checkout.session.completed`. Never commit credentials.

The seed can be run again: it replaces only sample orders, preserves non-sample orders, and ensures the example users/configurations exist.

## Tests and CI

```sh
npm run test:unit
npm run test:integration
npm run test:e2e
npm run screenshots
npm run typecheck
npm run lint
npm run build
```

| Suite | Coverage and prerequisites |
| --- | --- |
| Unit | Pure logic such as pricing, authorization, currency preference, order snapshots, session users, security headers, SEO and message catalogs; no database required. |
| Integration | Real PostgreSQL in a disposable Testcontainers Docker container: signed webhooks, duplicate/concurrent delivery, checkout and Stripe session reuse, configuration and upload ownership, user provisioning, thank-you access, dashboard permissions and revenue. Docker must be running. |
| End-to-end | Chromium tests against the production build in Spanish and English: home, upload, design, preview, currency, SEO, orders and thank-you flows with signed-in sessions, and a signed checkout webhook. A reachable PostgreSQL database is required. |
| Screenshots | `@screenshots` tests capture the main screens in both languages and three viewports into `test-results/capturas/`; the four English 1280 × 800 captures shown above are also written to `docs/assets/`. Excluded from normal end-to-end runs. |

Playwright loads `.env.example` without overriding existing environment variables. Export `DATABASE_URL` in the shell if your test database differs from the example. Its `globalSetup` runs `prisma migrate deploy`, creates a complete configuration using local `public/samples/` images, exposes its ID to workers, and deletes that configuration after the run. Use a local test database. Playwright builds and starts the app on port 3100 and sets matching application/Kinde URLs. The suite also starts a local session issuer (`e2e/jwks-server.mjs`) and points the application's Kinde issuer URL at it, so signed-in tests use cookies signed by that issuer instead of a real Kinde login. It never submits payments: tests post signed `checkout.session.completed` events to the webhook. The demo banner test runs only with `DEMO_MODE=true`.

CI runs lint, type checking, unit/integration tests and a production build. A separate end-to-end job provisions PostgreSQL 16, installs Chromium and runs Playwright with fictitious service settings and demo mode enabled. On failure, it uploads `playwright-report`. The workflow has read-only repository permissions and cancels the previous run of the same branch. Dependabot proposes weekly npm and GitHub Actions updates: minor and patch npm updates are grouped, major versions are excluded, and `@kinde-oss/kinde-auth-nextjs` and `jose` stay pinned.

## Project structure

```text
src/app/[locale]/configure/       Upload, design and checkout preview
src/app/[locale]/orders/          Signed-in buyer's paid orders
src/app/[locale]/thank-you/       Owner-only order summary and payment polling
src/app/[locale]/dashboard/       Paid-order metrics, queries and status actions
src/app/api/webhooks/             Stripe webhook route
src/components/                   Shared UI and server-rendered DemoBanner
src/config/                       Currencies, price list and security headers
src/i18n/                         Locale routing and request configuration
src/lib/                          Pricing, authorization and order processing
messages/                         Spanish and English texts by namespace
prisma/                           Schema, migrations and sample-order seed
tests/unit/                       Pure logic tests
tests/integration/                Database-backed tests and service mocks
e2e/                              Playwright setup, browser tests and captures
docs/assets/                      Generated portfolio screenshots
.github/                          CI workflow and Dependabot settings
```

## Engineering focus

This project's work centres on idempotent payment processing, integer-cent money handling, server-side authorization, the dashboard with demo mode and immutable sample orders, automated tests, and CI.
