# Charges, trip profit and reports — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Group 4 of the colleague's points (8, 12, 7): new charge kinds, pending charges, TONU billing, dispatcher commission, estimated profit, factored invoices, fuller reports.

**Architecture:** One migration (0047) carries every schema and function change. `load_charges` keeps meaning "approved"; pending charges live in their own table and reach it only through one database function. Profit and commission are computed in the database, so the rights check cannot be skipped.

**Tech Stack:** Next.js 16, Supabase Postgres, Vitest, Playwright. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-02-charges-profit-reports-design.md` (approved, decision 397).

## Global Constraints

- No commits. Each task ends with green tests and a ledger line.
- Migration `supabase/migrations/20261202110000_0047_charges_profit_reports.sql`; 0001–0046 are not edited; no backfill of existing rows.
- Copied functions and views: always the latest version, changed only where this plan says. A changed return type means drop, create, revoke and grant again, plus the one-signature check.
- New tables: `id`, `organization_id`, `created_at`, `updated_at` with trigger, row security, `prevent_org_change()`, select policies through helper functions, writes only through functions.
- Server actions: guard on the first line, only `ActionError(code)`, `recordAuditEvent` on success. Every read filtered by the session room.
- UI text English, sentence case, no "!"; colour tokens only; forms through `useFormAction`.
- Money integer cents, half rounds up; miles in tenths; "today" is `todayIn(tz)` / `room_today`.
- Kinds, in order after `storage` and before `misc`: `layover, tonu, extra_stop, extra_mileage, tarping, driver_assist, permit`. Labels: Layover, TONU, Extra stop, Extra mileage, Tarping, Driver assist, Permit.
- RPM basis: all charges except `lumper`. Driver pay: unchanged.
- Profit: 28 days ending on the delivery day (today if not delivered); under 500.0 mi uses the fleet, marked "fleet average"; no expenses reads "No expense data" and shows no profit.
- Database, seed and e2e run only on the owner's machine. No `src` or migration edits while such a run is reading the tree.

## Review Focus

1. A pending charge counted in an invoice, settlement, gross or RPM — never (Task 1 qa-rls case `pending stays out`).
2. Two people approve the same pending charge at once — one `load_charges` row (Task 1 qa-rls case `approve twice`).
3. A member with reports view but no payroll view asks for profit by direct call — refused (Task 1 qa-rls case `profit needs payroll`).
4. A TONU load whose invoice is voided — returns to the ready list with billing `not_ready`, never `ready_to_bill` (Task 1 qa-rls case `void tonu`).
5. Loads with no miles, no truck or no expenses — profit is unknown with its reason, never zero (Task 6 test `unknown profit`).

---

### Task 1: Migration 0047 and types

**Files:** Create the migration; Modify `src/types/database.ts`, `scripts/qa-rls.cases.mjs`, `docs/deployment.md`; Test `src/lib/audit/mapping.test.ts`.

**Produces (SQL):**
- Seven kinds in `load_charges_kind_check`, `invoice_lines` kind check, and `accounting_settings_qbo_item_names_check`.
- `load_pending_charges (load_id, kind not linehaul/fuel_surcharge, amount_cents > 0, description ≤ 200, status pending|approved|rejected default pending, created_by, decided_at, decided_by, charge_id)`; select for loads view.
- `pending_charge_add(p_org, p_load_id, p_kind, p_amount_cents, p_description) returns uuid`; `pending_charge_decide(p_org, p_id, p_approve boolean) returns text` (`approved`, `rejected`, or `unchanged` when already decided). Both need loads edit and lock the load row. Refusals: `not_found`, `forbidden`, `invalid_choice`, `charges_locked` (approve when billing is billed or paid), `load_cancelled` (a cancelled load takes `tonu` only). Approve appends at `max(sequence) + 1`.
- `loads_billing_after_delivery` also allows `status = 'cancelled' and billing_status in ('billed','paid')`.
- `invoice_create`: a cancelled, not imported load with billing `not_ready` and TONU charges above zero is accepted; only TONU lines and total; issue date not before the cancellation day; papers needed: rate confirmation only. `invoice_void`: a cancelled load returns to `not_ready`; refused with `invoice_factored` while marked.
- `accounting_ready_list`: adds such TONU loads (total = TONU sum, no live invoice, papers by the same rule) and appends `status`, `cancelled_at`.
- `dispatcher_commission_terms (member_id, percent numeric(5,2) 0–100, valid_from date, unique (organization_id, member_id, valid_from))`; insert through `commission_terms_add(p_org, p_member_id, p_percent, p_valid_from)` by a room admin; readable by room admins and by members with reports view and payroll view.
- `load_commission_cents(p_org, p_load_id)`: percent valid on the delivery day × approved charges; cancelled load: TONU on the cancellation day; no terms: null. Internal.
- `load_profit(p_org, p_load_ids uuid[]) returns table (load_id, revenue_cents, lumper_cents, driver_pay_cents, driver_pay_settled, commission_cents, truck_cost_cents, cost_source text truck|fleet|none, profit_cents, missing text)`; needs reports view and payroll view (`forbidden`); at most 200 ids (`too_many`). `missing` is `miles`, `truck`, `expenses`, `pay_terms` or null; `profit_cents` null when missing. Driver pay: live settlement lines of the load for each seated driver, else the 0042 `settlement_fill` formulas.
- `invoices.factored_on, factor_name, factor_fee_cents, factor_advance_cents` (all set or all null; fee and advance ≥ 0, together ≤ total); `accounting_settings.factor_name, factor_fee_percent numeric(5,2)`; `invoice_factor(p_org, p_invoice_id, p_expected_updated_at, p_on, p_name, p_fee_cents, p_advance_cents)` and `invoice_unfactor(p_org, p_invoice_id, p_expected_updated_at, p_reason)`; only issued invoices. `invoice_list` gains the four columns and `customer_mc_number` if absent.
- `load_list` appends `rate_basis_cents` and `pending_cents`.
- `report_loads` adds `basis_cents`; TONU-only rows come from a separate internal `report_tonu(p_org, p_from, p_to)` so loads and miles do not move. `report_summary` adds `tonu_cents` (inside `revenue_cents`), `trucks`; its cancelled figure leaves TONU out. `report_breakdown` adds `empty_tenths`, `empty_known`, `pending_cents`; RPM sums use the basis. `report_trend` accepts `month`, `year`.
- `report_dispatcher_money(p_org, p_from, p_to) returns table (member_id, commission_cents, profit_cents, profit_unknown int)`; same rights as `load_profit`.
- `audit_required_rights` = 0046's list plus `load,pending_add`, `load,pending_approve`, `load,pending_reject` (loads edit), `invoice,factor`, `invoice,unfactor` (accounting edit); commission terms follow the pair used for team changes.

- [ ] **Step 1: Add the new audit pairs to `mapping.test.ts`.** Run `npx vitest run src/lib/audit/mapping.test.ts`. Expected: FAIL.
- [ ] **Step 2: Write the migration** with a closing self-check block (grants, one signature, `search_path`).
- [ ] **Step 3: Types and qa-rls cases:** the four named in Review Focus, plus other room refused for every new function and table, approve refused once billed, factored invoice not voidable, commission rows not editable.
- [ ] **Step 4: Run** the same test and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Deployment note:** 0047 before the app.

### Task 2: Charge kinds everywhere

**Files:** Modify `src/lib/loads/model.ts`, `src/lib/loads/rate-con-draft.ts`, `src/lib/documents/rate-con-prompt.ts`, `src/lib/imports/history.ts`, `src/lib/reports/stats-charts.ts`, and every exhaustive list typecheck reports; Test the matching test files.

- [ ] **Step 1: Tests:** `CHARGE_KINDS` values and labels in the order above; a rate confirmation line "TONU" maps to `tonu`, "Layover" to `layover`, "Tarp fee" to `tarping`; QBO item names include the seven; pay calculation ignores them.
- [ ] **Step 2: Run** `npx vitest run src/lib/loads src/lib/documents src/lib/imports src/lib/accounting src/lib/payroll`. Expected: FAIL on the new cases.
- [ ] **Step 3: Implement.** **Step 4: Run** the same and typecheck. Expected: PASS.

### Task 3: RPM basis

**Files:** Modify `src/lib/loads/money.ts`, `card-miles.ts`, `list.ts`, `queries.ts`, `src/components/loads/{load-charges,load-columns,load-card}.tsx`, `src/lib/trips/{view,plan,queries,types}.ts`; Test beside them.

**Produces:** `rateBasisCents(c)` = all kinds except lumper; `loadRatePerMile({rate_cents, loaded_mi})`; rows read `rate_basis_cents`.

- [ ] **Step 1: Tests:** linehaul 200000 + detention 10000 + lumper 5000 gives basis 210000; list, card and trip panel give the same RPM for that load.
- [ ] **Step 2: Run** `npx vitest run src/lib/loads src/lib/trips src/components/loads`. Expected: FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run** the same. Expected: PASS.

### Task 4: Pending charges

**Files:** Create `src/lib/loads/pending-charges.ts`, `src/components/loads/pending-charges.tsx`, tests; Modify `src/lib/actions/loads.ts`, `src/lib/loads/{queries,list}.ts`, `src/components/loads/load-card.tsx`.

**Produces:** actions `addPendingCharge`, `decidePendingCharge`; `PENDING_KINDS`; list filter "Pending charges".

- [ ] **Step 1: Tests:** guard first; error texts, including "This load is already invoiced. Void the invoice to add a charge."; second Approve succeeds silently; pending total shown apart from the approved total; buttons hidden without loads edit; a cancelled load offers TONU only.
- [ ] **Step 2: Run** them. Expected: FAIL. **Step 3: Implement.** **Step 4: Run** them. Expected: PASS.

### Task 5: TONU invoice, commission terms, factored mark

**Files:** Modify `src/lib/accounting/{papers,rules,screen,queries,settings,snapshot}.ts`, `src/lib/actions/{accounting,team}.ts`, `src/components/accounting/{accounting-screen,invoice-forms}.tsx`, `src/app/(app)/settings/{accounting,team}`; Create `src/lib/accounting/factor-csv.ts`, `src/app/(app)/accounting/factor-export/route.ts`, `src/lib/team/commission.ts`, tests.

**Produces:** `parsePercent2(text): number | null`; `factorFeeCents(total, percent)`; CSV columns `invoice_number, invoice_date, due_date, customer, mc_number, load_number, reference, amount, fee, advance`, up to 100 ids.

- [ ] **Step 1: Tests:** snapshot of a TONU load keeps only TONU lines and needs only the rate confirmation; percent 0, 100 and 12.35 accepted, -1, 100.01 and 1.234 refused; fee 3% of 123456 is 3704; CSV escapes formulas like the existing export, refuses 101 ids, reads only the active room; void offers no button while factored; filters Factored and Not factored.
- [ ] **Step 2: Run** them. Expected: FAIL. **Step 3: Implement.** **Step 4: Run** them. Expected: PASS.

### Task 6: Estimated profit

**Files:** Create `src/lib/profit/{view,queries}.ts`, `src/components/loads/profit-block.tsx`, tests; Modify load card and trip panel.

**Produces:** `profitLines(row): {label, cents | null, note}[]`, `tripProfit(rows)` (unknown if any load is unknown), `canSeeProfit(session)`.

- [ ] **Step 1: Tests:** `unknown profit` for each `missing` value; "fleet average" note; "Estimated" label; trip sum; no query and nothing shown without both rights.
- [ ] **Step 2: Run** them. Expected: FAIL. **Step 3: Implement.** **Step 4: Run** them. Expected: PASS.

### Task 7: Reports and print

**Files:** Modify `src/lib/reports/{period,metrics,screen,csv,queries}.ts`, `src/components/reports/{reports-screen,trend-chart}.tsx`; Create `src/app/(print)/reports/page.tsx`, tests.

- [ ] **Step 1: Tests:** This year and Last year ranges; month and year buckets fill gaps; metrics: deadhead %, loaded and all-mile RPM, average per load, average per truck, zero miles gives a dash; money columns absent without both rights, in CSV and print too; print page guarded by `requireModule("reports")`.
- [ ] **Step 2: Run** `npx vitest run src/lib/reports src/components/reports`. Expected: FAIL. **Step 3: Implement.** **Step 4: Run** the same. Expected: PASS.

### Task 8: Seed, e2e, documents, whole suite

**Files:** Modify `scripts/seed-data/*`, `scripts/seed-steps/*`, `e2e/{loads,accounting,reports}.spec.ts`, `docs/releases`, `docs/requests/2026-11-30-colleague-13-points.md`.

- [ ] **Step 1: Seed:** one pending charge, one cancelled load with TONU, two commission terms, one factored invoice (fictional).
- [ ] **Step 2: e2e:** add, approve and reject a charge; TONU invoice; mark Factored and download; dispatcher comparison and print page.
- [ ] **Step 3: Run** `npm run lint && npm run typecheck && npm run test`. Expected: 0 failed.
- [ ] **Step 4:** Final Opus review, one fix pass, then the owner's `npm run qa`.
