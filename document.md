# Gym Management SaaS — Feature & Function Record

Single-gym management application deployed per gym ("per-gym install" model).
Built against the existing Supabase PostgreSQL schema.

Last updated: 2026-08-27

---

## Tech Stack

| Layer    | Technology                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------------- |
| Frontend | React 18, React Router v6, Vite, Tailwind CSS v4, React Hook Form + Zod, Axios, React Hot Toast, date-fns, Lucide icons |
| Backend  | Node.js 22, Express 5, JWT (httpOnly cookies), bcryptjs, Zod validation, pino/pino-http logging                         |
| Database | Supabase PostgreSQL via `pg` (node-postgres), parameterized queries, custom SQL migration runner                        |
| Security | helmet, CORS (credential-aware), express-rate-limit, httpOnly SameSite cookies                                          |
| Payments | eSewa / Khalti / Fonepay — planned (columns and methods reserved, integration pending)                                  |

---

## Project Structure

```
server/
  src/
    config/env.js              # env loading + validation
    db/
      pool.js                  # pg Pool, query(), withTransaction()
      run-migrations.js        # ordered SQL migration runner (schema_migrations table)
      seed.js                  # roles, permissions, role_permissions, owner account
      migrations/
        001_baseline.sql       # full existing schema (idempotent CREATE IF NOT EXISTS)
        002_additive.sql       # additive columns + indexes only
    middleware/
      auth.js                  # requireAuth, requireRoles, signToken, cookie options
      error.js                 # notFound, errorHandler (Zod, HttpError, pg errors)
    services/
      auth.service.js
      members.service.js
      plans.service.js
      memberships.service.js
      payments.service.js
      attendance.service.js
      stats.service.js
    routes/
      index.js                 # /api router mount point + /health
      auth.routes.js
      members.routes.js
      plans.routes.js
      memberships.routes.js
      payments.routes.js
      attendance.routes.js
      stats.routes.js
    utils/                     # asyncHandler, HttpError, logger
    app.js                     # express app assembly
    index.js                   # entrypoint + graceful shutdown

client/
  src/
    lib/api.js                 # axios instance (credentials), apiErrorMessage helper
      context/AuthContext.jsx    # session state, login/logout
      context/ThemeContext.jsx   # dark/light toggle, localStorage persistence
      components/
        ui.jsx                   # Button, Input, Select, Label, Card, Badge, Modal, Spinner, PageHeader (dark mode variants)
        ProtectedRoute.jsx       # role-based route gating, ROLE_ROUTES config
      layouts/DashboardLayout.jsx # role-filtered sidebar, role badge, theme toggle, sign-out
      pages/
        LoginPage.jsx            # email/password + theme toggle
        DashboardPage.jsx        # role-specific stat cards per STAT_CARDS map
        MembersPage.jsx          # search, add, renew modal
        MembershipsPage.jsx      # pause/resume/delete
        AttendancePage.jsx       # scan box + daily log
        PaymentsPage.jsx         # payment recording
        PlansPage.jsx            # plan CRUD (owner/manager)
        UsersPage.jsx            # owner-only staff account CRUD
```

---

## Authentication & Roles

- Login with email + password; JWT signed and stored in an httpOnly cookie (`gf_token`, SameSite=Lax, Secure in production, 7-day expiry).
- Every login attempt is written to `login_history` (IP, device/user-agent, success flag) — including failures.
- `GET /api/auth/me` re-hydrates the session from the database on page load.
- Roles live in `user_roles`: **owner, manager, staff, trainer** (seeded).
- Permission model exists in DB (`permissions`, `role_permissions`, seeded matrix below) — route enforcement currently uses role names.
- No self-registration: accounts are created by seed (owner) or via the Users page (owner creates staff/trainer accounts).

### Role → permissions matrix (seeded)

| Permission         | owner | manager | staff | trainer |
| ------------------ | ----- | ------- | ----- | ------- |
| members.read       | Y     | Y       | Y     | Y       |
| members.write      | Y     | Y       | Y     | -       |
| plans.manage       | Y     | Y       | -     | -       |
| memberships.manage | Y     | Y       | Y     | -       |
| payments.record    | Y     | Y       | Y     | -       |
| attendance.manage  | Y     | Y       | Y     | -       |
| classes.manage     | Y     | Y       | -     | -       |
| equipment.manage   | Y     | Y       | -     | -       |
| users.manage       | Y     | -       | -     | -       |
| reports.view       | Y     | Y       | -     | -       |

---

## Database

Baseline = existing schema (unchanged). Migration `002_additive.sql` adds only NULLable/defaulted columns:

- `payments.status VARCHAR NOT NULL DEFAULT 'completed'`
- `payments.created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`
- `members.rfid_card_uid VARCHAR` (unique partial index)
- `memberships.paused_from DATE`

Additional indexes: `members(full_name)`, `memberships(member_id, expiry_date DESC)`, `attendance(date DESC)`, partial unique on `rfid_card_uid`.

Tables in use today: `users`, `user_roles`, `permissions`, `role_permissions`, `login_history`, `membership_plans`, `members`, `memberships`, `payments`, `attendance`.
Tables present but not yet surfaced in UI/API: `audit_logs`, `trainers`, `trainer_member`, `workout_programs`, `assigned_workouts`, `classes`, `class_bookings`, `equipment`, `equipment_maintenance_logs`, `invoices`, `member_progress`, `analytics_attendance`, `analytics_revenue`.

---

## API Endpoints (mounted under `/api`)

### System
| Method | Path      | Access | Notes                                    |
| ------ | --------- | ------ | ---------------------------------------- |
| GET    | `/health` | public | returns `{ status, db: up/unreachable }` |

### Auth (`/auth`)
| Method | Path           | Access                         | Notes                                  |
| ------ | -------------- | ------------------------------ | -------------------------------------- |
| POST   | `/auth/login`  | public (rate-limited 50/15min) | sets JWT cookie, records login_history |
| POST   | `/auth/logout` | public                         | clears cookie                          |
| GET    | `/auth/me`     | authenticated                  | fresh user record incl. role_name      |

### Members (`/members`)
| Method | Path   | Access                | Notes                                                                   |
| ------ | ------ | --------------------- | ----------------------------------------------------------------------- |
| GET    | `/`    | authenticated         | search (name/email/phone/rfid), filter active/inactive, pagination      |
| POST   | `/`    | owner, manager, staff | creates member (email required by schema)                               |
| GET    | `/:id` | authenticated         | includes active membership (plan name, expiry, paused) via lateral join |
| PATCH  | `/:id` | owner, manager, staff | partial update incl. `isActive`, `rfidCardUid`                          |
| DELETE | `/:id` | owner, manager        | soft archive (`is_active = false`)                                      |

### Membership Plans (`/plans`)
| Method | Path   | Access         | Notes                         |
| ------ | ------ | -------------- | ----------------------------- |
| GET    | `/`    | authenticated  | all plans ordered by duration |
| POST   | `/`    | owner, manager | name + price + duration_days  |
| PATCH  | `/:id` | owner, manager | edit name/price/duration      |

### Memberships (`/memberships`)
Status is computed: `cancelled` if `cancelled_at` is set, else `paused` if `is_paused`, else `active` if `expiry_date >= CURRENT_DATE`, else `expired`. No stale-status jobs needed.

| Method | Path          | Access                | Notes                                                                                            |
| ------ | ------------- | --------------------- | ------------------------------------------------------------------------------------------------ |
| GET    | `/`           | authenticated         | filter by memberId/status/expiringWithinDays, pagination                                         |
| POST   | `/`           | owner, manager, staff | sell/renew: computes expiry = start + duration − 1 inside transaction, updates `members.plan_id` |
| POST   | `/:id/pause`  | owner, manager, staff | sets `is_paused`, stamps `paused_from`; blocked for already-paused/expired/cancelled             |
| POST   | `/:id/resume` | owner, manager, staff | extends `expiry_date` by elapsed paused days, accumulates `paused_days`                          |
| DELETE | `/:id`        | owner, manager        | cancel/soft-delete membership (sets `cancelled_at`, reason, actor); no hard delete               |

### Payments (`/payments`)
| Method | Path          | Access                | Notes                                                                                         |
| ------ | ------------- | --------------------- | --------------------------------------------------------------------------------------------- |
| GET    | `/`           | authenticated         | filter member/method (cash/esewa/khalti/fonepay), pagination, shows receiver name             |
| POST   | `/`           | owner, manager, staff | cash-style immediate payment, records `received_by` user                                      |
| POST   | `/:id/void`   | owner, manager        | void a payment with optional reason; writes audit log                                         |
| POST   | `/:id/refund` | owner, manager        | full/partial refund for completed payments; tracks `refunded_amount` and status               |
| —      | service-level | internal              | `createPendingPayment()`, `completePayment()`, `failPayment()` ready for gateway integrations |

### Attendance (`/attendance`)
| Method | Path    | Access                | Notes                                                                                                                                                                   |
| ------ | ------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/`     | authenticated         | filter by date/memberId, pagination, joined member names                                                                                                                |
| POST   | `/scan` | owner, manager, staff | body `{ cardUid }` or `{ memberId }`; toggles: open visit → check-out, else check-in; rejects unknown cards and inactive members; source recorded as `rfid` or `manual` |

This endpoint is the contract for the future front-desk RFID reader.

### Stats (`/stats`)
| Method | Path | Access        | Notes                                                                                                                    |
| ------ | ---- | ------------- | ------------------------------------------------------------------------------------------------------------------------ |
| GET    | `/`  | authenticated | month label, active members, active memberships, expiring within 7 days, completed revenue this month, today's check-ins |

### Users (`/users`) — owner-only staff management
| Method | Path | Access | Notes                                                                                                       |
| ------ | ---- | ------ | ----------------------------------------------------------------------------------------------------------- |
| GET    | `/`  | owner  | list all staff users with role_name and is_active                                                           |
| POST   | `/`  | owner  | create new staff account (name, email, phone, role, password); hashes password, creates user + assigns role |
| GET    | `/:id` | owner | get a staff user by ID |
| PATCH  | `/:id` | owner | update staff account (name, phone, role, isActive) |
| DELETE | `/:id` | owner | soft-delete (deactivate) staff; prevents self-deactivation |

Global rate limit: 600 req/15min per IP on `/api`.

---

## Frontend Pages

| Route          | Page        | Functions                                                                                                                                                       |
| -------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/login`       | Login       | email/password sign-in with dark/light theme toggle; redirects to dashboard when session exists                                                                 |
| `/`            | Dashboard   | role-specific stat cards: owner=5 cards (all stats + greeting), manager=4 cards, staff=2 cards (members + quick check-in prompt), trainer=1 card (welcome only) |
| `/members`     | Members     | searchable/filterable table, add-member modal, per-row Renew action (plan picker + start date → creates membership)                                             |
| `/memberships` | Memberships | all memberships with computed status badges, pause/resume buttons, delete (confirm dialog), pagination                                                          |
| `/attendance`  | Attendance  | scan box (card UID or member ID, toggle in/out), date filter, daily visit log with in-gym/left state                                                            |
| `/payments`    | Payments    | payment history, record-payment modal (member select, amount, method, reference code)                                                                           |
| `/plans`       | Plans       | plan cards, create modal, edit modal (owner/manager only)                                                                                                       |
| `/users`       | Users       | owner-only staff account management: list, create, edit role/name/email/active status, deactivate with confirmation                                             |

Shared behavior:
- **Dark mode** with localStorage persistence; toggle in sidebar header (sun/moon icon) and login page.
- Session bootstrap via `/auth/me`; unauthenticated users redirected to `/login`.
- **Role-based routing**: `/users` → owner only, `/plans` → owner+manager, `/memberships|/payments|/attendance` → owner+manager+staff, `/members` → all authenticated.
- **Role badge** displayed in sidebar header below user name.
- **Role-filtered sidebar navigation**: trainer sees only Members; staff sees Members/Memberships/Payments/Attendance; manager sees all except Users; owner sees all.
- Toast notifications for success/error; server field-validation errors displayed inline.
- Sidebar navigation filtered to available pages; user name + sign-out at bottom.

---

## Setup & Operations

```bash
# 1. Configure
cp server/.env.example server/.env   # fill DATABASE_URL, JWT_SECRET

# 2. Database
npm run migrate                      # applies 001_baseline + 002_additive (idempotent)
npm --prefix server run seed         # roles, permissions, owner account
                                     # SEED_OWNER_EMAIL / SEED_OWNER_PASSWORD override defaults

# 3. Develop
npm run dev:server                   # Express on :4000
npm run dev:client                   # Vite on :5173 (proxies /api -> :4000)

# 4. Production build (frontend)
npm --prefix client run build
```

Default seeded owner login is configured via `SEED_OWNER_EMAIL` / `SEED_OWNER_PASSWORD` during `npm --prefix server run seed`. The seeded owner is marked `must_change_password=true` and must set a new password on first login. Do not use default development credentials in production.

---

## Pending / Roadmap

1. Payment gateways — eSewa (epay v2 signature flow), Khalti (ePayment initiate/lookup), Fonepay QR; wire into `createPendingPayment`/`completePayment`.
2. ~~Staff management page~~ — **Done**: owner-only Users page with create/edit/deactivate.
3. Two-factor authentication — `twofa_secret` column exists; speakeasy + qrcode TOTP enrollment/login step.
4. RFID device hardening — dedicated device token/auth so reader hardware can call `/api/attendance/scan` without an interactive session.
5. Deployment — frontend to Vercel, backend host, production env vars, custom domain.
6. Screens for remaining schema: classes & bookings, trainers & assignments, workout programs, equipment & maintenance logs, member progress tracking, invoices, reports/analytics views.
7. Audit trail writing (audit_logs table exists; no writer yet).
