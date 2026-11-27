# Manual Test Checklist

## Setup

> Run against a **test database only** (never dev/prod data). Temp passwords are printed by CLI commands below; do not commit them.

```bash
# 1) Configure test DB
export DATABASE_URL="postgres://USER:PASSWORD@HOST:5432/gym_test"
export JWT_SECRET="replace-with-test-secret"
export NODE_ENV=test

# 2) Migrate
npm --prefix server run migrate

# 3) Create platform admin (prints temp password once)
npm --prefix server run create-admin -- --type platform --name "Platform Admin" --email platform@test.local

# 4) Start server/client
npm --prefix server run dev
npm --prefix client run dev
```

Create test data via admin API/UI (platform admin):
- Franchise A (`fr-a`), Franchise B (`fr-b`).
- Gym A1 in Franchise A, Gym B1 in Franchise B, Gym IND independent.
- Create first owner for each gym (temp password shown once). Create one device per gym.
- Create one franchise admin for Franchise A and one for Franchise B.

## Checklist

| # | Step | Expected result | Pass/Fail | Automated coverage |
|---|------|-----------------|-----------|--------------------|
| 1 | Log in as admin with no 2FA enabled; complete 2FA setup using a real authenticator app; log in with valid 6-digit code; try wrong code. | Setup requires secret/otpauth; enabling requires valid code; login accepts valid TOTP and rejects wrong/missing TOTP. |  | Partial (TOTP util/unit possible; real authenticator flow manual) |
| 2 | First admin login with `must_change_password=true`. | Admin is forced to `/admin/change-password`; other admin routes blocked until changed. |  | Partial (middleware logic testable) |
| 3 | Log in as gym user in one tab/browser and admin in another. Log out admin. Log out user. | Sessions coexist (separate cookies). Logging out one does not clear the other. |  | Yes (cookie coexistence/logout integration test) |
| 4 | As franchise admin A, open gym switcher and try to navigate to franchise B/independent gym by URL or forged request. | Switcher shows only allowed gyms; direct/forged `X-Gym-Id` returns 403 and UI returns to switcher. |  | Yes (access resolution integration test) |
| 5 | Create device and regenerate secret. Close/reopen modal; inspect network list responses. | Secret shown once in modal with copy/warning; never shown again; no secret in list endpoints. |  | Yes (API response tests) + manual UI check |
| 6 | Regenerate secret, then test old and new secret in device simulator Live mode. | Old secret fails auth; new secret works immediately; scans recorded. |  | Yes (device auth integration test) |
| 7 | Reset owner password while owner is logged in elsewhere. | Owner’s old session is rejected on next request; must change password with temp password. |  | Yes (token_version invalidation test) |
| 8 | Transfer a gym to another franchise while franchise admin has it open/selected. | Old franchise admin loses access on next request (403). |  | Yes (transfer immediate effect test) |
| 9 | Platform admin admins table vs franchise admin admins table. | Platform sees all admins; reset-password action only for franchise admins; cannot edit/deactivate/reset other platform admins. Franchise admin sees only own-franchise admins, no action buttons, no platform admins in list/search/GET by id (404). |  | Yes (visibility/permission tests) + manual UI check |
| 10 | Create gym wizard in all three modes: existing franchise, new franchise, independent. | Gym created with correct `franchise_id` (or NULL for independent); optional first owner/device created; temp secrets shown once. |  | Yes (API tests) + manual wizard UX |
| 11 | Suspend a gym; test owner login, device scan/poll, admin access. | Suspended gym behaves as intended (owner login denied/inactive gym, device auth denied, admin access denied by resolveGymAccess). |  | Yes (API integration test) |
| 12 | Open read-only admin pages (members, memberships, payments, attendance, reports, audit log). | No edit/void/delete controls visible; API rejects mutation attempts. |  | Yes (route permission tests) + manual UI check |
| 13 | Visual/usability pass on laptop and tablet width. | Loading/empty/error states present; layout usable; modals readable; no secret/password persisted after close. |  | No (manual) |

## Additional manual checks

| # | Step | Expected result | Pass/Fail | Automated coverage |
|---|------|-----------------|-----------|--------------------|
| 14 | Try cross-site state-changing admin request (different origin) without proper cookie context. | Request rejected/ineffective due SameSite=Strict + CORS/origin controls. |  | Partial (security config) |
| 15 | Step-up modal for create admin, reset any password, transfer/suspend gym, regenerate device secret. | Action blocked until fresh step-up; stale step-up rejected. |  | Yes (step-up integration test) |
| 16 | Attempt to deactivate/demote last active owner and last active platform admin. | Guard error shown; no change applied. |  | Yes (guard tests) |
| 17 | Verify platform audit log records cross-gym first access and admin creation. | Entries exist in `platform_audit_logs` with admin_id/action/target/details; no secrets/passwords. |  | Partial (depends on implementation) |
## Service Billing Manual Checks

| # | Step | Expected result | Pass/Fail | Automated coverage |
|---|------|-----------------|-----------|--------------------|
| B1 | Create an independent gym and a franchise with two outlets (platform admin). | Billing accounts/subscriptions auto-created; trial days applied; accounts appear in Billing page. |  | Partial (creation logic testable) |
| B2 | Generate a quote for an account, change outlets/devices/GB/period/discount/custom fee. | Breakdown updates; totals match calculator; custom fee replaces subtotal but breakdown still shown. |  | Yes (calculateServiceFee unit tests) |
| B3 | Create draft invoice from quote, issue it, record full payment. | Invoice becomes paid; `paid_until` extends to period end (from max(today, paid_until)); banner clears if applicable. |  | Yes (integration test for extension/idempotency; partial) |
| B4 | Record partial payment on an issued invoice. | Invoice stays issued until completed payments cover total; paid_until recomputes only when covered. |  | Partial (service logic; needs full integration run) |
| B5 | Void a completed payment with reason (step-up required). | Payment becomes void; paid_until and invoice status recomputed; audit log written. Stale/missing step-up rejected. |  | Partial (step-up endpoint rejection test) |
| B6 | Let an account go overdue / pass grace; check banners for owner, manager, staff, trainer, franchise admin. | Banner shows for due_soon/overdue/critical. Staff/manager/trainer see only short message, no amounts/dates/invoices. Outlet owner sees paid-until/status only. Independent owner sees invoices/payments. Franchise admin sees franchise data only. |  | Partial (service-status visibility integration tests) |
| B7 | Snooze a billing flag (end date, reason, step-up). Verify banner hidden for gym roles, visible as real state for platform admin. End snooze early. | Snooze modal enforces reason/date/max; banner hidden during snooze; "Active snooze" badge shown; returns after expiry. |  | Partial (snooze server tests needed) |
| B8 | Print an invoice/receipt from platform admin and allowed read-only role. | Print view shows invoice number, account, period, line items, subtotal/discount/tax/total, payments received, balance, status, operator placeholder details. |  | No (manual/visual) |
| B9 | Transfer a gym between franchise and independent. | Confirmation modal shows old/new account due state. After transfer, gym resolves to new billing account; warning logged in platform audit logs. |  | Partial (transfer integration test) |
| B10 | Try billing action with stale/missing step-up. | Server rejects with 403/step-up required; UI modal alone not sufficient. |  | Yes (step-up rejection integration tests) |
| B11 | Generate upcoming invoices preview, confirm, click again. | Preview shows candidates; confirm creates drafts; second run does not create duplicates. |  | Partial (API logic; needs integration run) |
| B12 | Gym app/billing table access. | Gym users cannot read billing tables directly; service-status returns only allowed fields. |  | Partial (grants test + visibility tests) |

## Audit Log / Detail / Permissions Manual Checks

| # | Step | Expected result | Pass/Fail | Automated coverage |
|---|------|-----------------|-----------|--------------------|
| C1 | Open Audit Log page as platform admin (platform audit log and gym audit log), franchise admin (own gym audit log), and owner (own gym audit log). | Page loads without error; logs show; admin actions show admin name; no 500. |  | Yes (auditLogs.integration.test.js) |
| C2 | Expand a franchise row and an independent gym row in platform admin Franchises/Gyms and Billing views. | Row expands lazily, shows loading/error states; shows gyms/admins/owners, paid-until/state, flag/snooze, outlets/devices/members, latest invoice/payment. Franchise admin cannot access detail endpoints (403). |  | Partial (platformDetail.integration.test.js for endpoints) |
| C3 | As platform admin, view Users and Members pages with affiliation columns and filter by franchise/gym. As franchise admin, view same pages. | Platform sees Gym/Franchise/outlet columns and can filter across accessible gyms; franchise sees own-franchise gyms only; gym roles see no affiliation columns. |  | No (not implemented in this pass) |
| C4 | As platform admin, add device and regenerate secret. As franchise admin, attempt add/regenerate (UI and forged request), then rename and toggle active. As gym role, attempt device change. | Franchise admin cannot create/regenerate (buttons hidden, server 403); can rename/toggle in own franchise; 403/404 for other franchise/independent gym. Gym roles cannot change devices. Audit logs record admin_id/gym_id/device_id and before/after, never secret. |  | Yes (devicePermissions.integration.test.js) |
| C5 | As franchise admin, open franchise billing dashboard. | Read-only paid-until/status, usage breakdown, invoices/payments, printable invoice; own franchise only. |  | No (not implemented in this pass) |

## Role hierarchy / permission matrix / toggles (Pass A)

| # | Step | Expected result | Pass/Fail | Automated coverage |
|---|------|-----------------|-----------|--------------------|
| R1 | As owner, receptionist, trainer: verify each allowed/forbidden action from the permission matrix. Trainer attempts renew/sell membership, record member payment, void/refund, log expense/maintenance, salary/compensation via UI and forged API request. | Forbidden actions hidden in UI and return 403 on server. Trainer can view members/detail, view expired/expiring memberships read-only, do manual attendance. |  | Partial (route role guards added; full matrix test not yet added) |
| R2 | Deactivate then reactivate a user, device, member, and membership plan. Check confirmation text, status badge, and button label. | Active shows "Deactivate", inactive shows "Reactivate"; matching confirmation; status badge updates. Deactivating user kills sessions; reactivating does not reset password. |  | Partial (server reactivate endpoints added for users/members/plans; UI toggle labels not fully applied everywhere) |
| R3 | Verify role rename visible everywhere: nav, user lists, role selectors, dashboard, admin user forms. No "staff" or "manager" role labels. | All role labels show Owner/Receptionist/Trainer; no manager role in gym UI. |  | Partial (client build passes; manual visual check needed) |
| R4 | As owner, attempt to create/edit/deactivate/reactivate/reset password for equal-or-higher role via forged request; attempt cross-gym/cross-franchise target. | 403; no escalation. Gym user management owner-only. |  | Partial (assertCanManageTarget wired in users/adminUsers services; table-driven tests not yet added) |
