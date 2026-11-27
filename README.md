# FitDesk

A multi-tenant gym management platform built as a bootcamp project and intended for real business use. It includes a gym operations app (members, memberships, payments, attendance, staff, devices) and an admin console for platform/franchise operators.

## What works today

- **Multi-tenant gym operations:** members, membership plans, memberships (sell/pause/resume/cancel), payments (record/void/refund), attendance, dashboard, audit logs.
- **Roles and access:** gym owner/receptionist/trainer roles, permission/action checks, forced password change, separate gym/admin sessions.
- **Admin console:** platform/franchise admin login with TOTP 2FA, step-up auth, gym switcher (`X-Gym-Id`), platform/franchise/gym/admin management, service billing UI.
- **Devices:** device secret auth (hash-only), heartbeat model, scan idempotency by `event_id`, RFID/fingerprint enrollment endpoints, browser simulator.
- **Finance/ops modules:** expenses, payroll compensation/salary payments, equipment/maintenance logs, transactions view, service billing accounts/invoices/payments.

## What is not built / partial

- Trainer/class/workout/progress/member-invoice/analytics modules (tables exist, app flows mostly missing).
- Real payment gateway end-to-end integration (env placeholders exist).
- Production hardening: backups, monitoring, staging, legal pages, CSRF hardening review, full deployment runbooks.
- Some legacy/cleanup inconsistencies.

  ## Tech stack

| Area | Tech |
|---|---|
| Frontend | React 18, Vite, React Router 6, Tailwind CSS 4, axios, react-hook-form, zod, react-hot-toast |
| Backend | Node.js, Express 5, pino, zod |
| Database | PostgreSQL (Supabase-compatible), `pg`, RLS, migrations |
| Auth/Security | JWT cookies, bcryptjs, TOTP, helmet, CORS, rate limiting |
| Testing/CI | Node test runner, GitHub Actions (server syntax check + client build) |

## Architecture

Mermaid code-

flowchart LR
  U[Gym Users] -->|gf_token cookie| FE[React/Vite SPA]
  A[Admins] -->|gf_admin + X-Gym-Id| FE
  D[Devices/Simulator] -->|Bearer device secret| API[Express API /api]
  FE --> API
  API -->|tenant-aware pool, SET LOCAL ROLE gym_app, RLS| DB[(PostgreSQL)]
  API -->|ownerQuery/platform ops| DB


## Getting started

```bash
# 1. Install
npm --prefix server install
npm --prefix client install

# 2. Configure env
cp server/.env.example server/.env
# Set DATABASE_URL, JWT_SECRET, APP_ENCRYPTION_KEY, CLIENT_ORIGIN. Do not commit secrets.

# 3. Migrate
npm run migrate

# 4. Seed (optional)
npm --prefix server run seed

# 5. Run dev
npm run dev:server
npm run dev:client
```

## Environment variable names

See `server/.env.example`. Key names: `NODE_ENV`, `PORT`, `CLIENT_ORIGIN`, `DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `COOKIE_NAME`, `ADMIN_COOKIE_NAME`, `ADMIN_JWT_EXPIRES_IN`, `APP_ENCRYPTION_KEY`, `DEVICE_HEARTBEAT_INTERVAL_SECONDS`, `DEVICE_ONLINE_MARGIN_SECONDS`, `DEVICE_SCAN_MAX_AGE_SECONDS`, SMTP (`SMTP_*`), gateway placeholders (`ESEWA_*`, `KHALTI_*`, `FONEPAY_*`).

## Tests

```bash
npm --prefix server test
npm --prefix server run test:integration
```

DB-backed integration tests require a separate test database via `TEST_DATABASE_URL` and should never be run against production. CI currently runs server syntax checks and client build.

## Project structure

```text
.
├── client/                 # React/Vite frontend
├── server/                 # Express API, DB, tests
│   ├── src/db/migrations/  # SQL migrations
│   ├── src/routes/         # API routes
│   ├── src/services/       # Business logic
│   └── test/               # Node tests
├── docs/                   # Project documentation
├── MANUAL_TESTS.md         # Manual QA checklist
└── README.md
```

