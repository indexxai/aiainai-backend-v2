# Jack indexx Pay subscriptions: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Jack's test site sells each plan as "Pay once" (unchanged) or "Subscribe" (renews through indexx Pay), and turns indexx Pay's plan messages into access and credits.

**Architecture:** `IndexxPayCheckout` (already Jack's indexx Pay client) gains the subscription calls and parses `subscription.*` messages into a new checkout event. `PaymentsService` gains `subscribe`, `manageUrl` and `subscriptionEvent`, reusing `applyPlan` for charges. Two billing routes and a `subscription` block in the billing summary feed the frontend.

**Tech stack:** NestJS + Mongoose, vitest with `MemoryModel` and a fake indexx Pay `fetch`; Next.js frontend (aiainai-frontend-v2).

**Spec:** `docs/superpowers/specs/2026-12-16-jack-indexx-pay-subscriptions-design.md`

## Global constraints
- Test branches only: backend `test` (worktree `jack-backend-gateway`), frontend `test`. Never `main` or `captain-jack-ai`.
- indexx Pay plan keys: `pro-month` 2000, `plus-month` 5000, `pro-year` 20000, `plus-year` 50000 (cents). Names: pro "Jack Plus", plus "Jack Power".
- `merchantCustomerRef` = workspace id (string).
- Subscriptions are offered only when the checkout is `IndexxPayCheckout`.
- Prepaid buying is unchanged; its tests must stay green.

## Review focus
1. A message for a subscription that isn't the workspace's current one (an old, replaced sign-up) must not change access.
2. `renewed` retried by indexx Pay applies once (marker per order).
3. Sign-up while paid up on prepaid: `startAt` = paid-until, so the first charge extends rather than overlaps.
4. `ended` after a refund removes access even if paid-until is in the future.
5. `plan_changed` down arrives at a renewal after `renewed`: plan drops, no credits are taken away mid-month.

---

### Task 1: indexx Pay client: plans, sign-up, manage link, plan messages
**Files:** `src/billing/indexxPayCheckout.ts`, `src/billing/checkout.ts`, test `src/billing/indexxPayCheckout.spec.ts`
**Produces:**
- `CheckoutEvent` gains `{ type: 'subscription'; name: SubscriptionEventName; subscription: GatewaySubscription; order: { merchantOrderRef: string; amountCents: number; currency: string } | null; previousPlanKey: string | null }`.
- `IndexxPayCheckout.ensurePlans(): Promise<void>` (PUT the four plans, once per process).
- `IndexxPayCheckout.subscribe(input: { planKey; customerRef; email; successUrl; cancelUrl; startAt?: Date }): Promise<{ id: string; url: string }>`.
- `IndexxPayCheckout.subscriptionsFor(customerRef: string): Promise<GatewaySubscription[]>`.
- `IndexxPayCheckout.manageUrl(subscriptionId: string): Promise<string>`.
- `planKeyFor(plan, interval)` / `planFromKey(key) → { plan, interval } | null`.
- [ ] Tests: parse a signed `subscription.renewed` into the event (order and subscription carried); an unsigned one throws; `ensurePlans` sends four PUTs with the right names and prices once; `subscribe` sends the workspace ref and ISO `startAt`, returns the checkout URL.
- [ ] Run `npx vitest run src/billing/indexxPayCheckout.spec.ts` → fail, implement, pass, commit.

### Task 2: plan messages to access
**Files:** `src/billing/payments.service.ts`, `src/database/schemas/workspace.schema.ts`, test `src/billing/indexxPay.subscriptions.spec.ts`
**Produces:** `Workspace.subscription` (`{ id, status, planKey, cancelAtPeriodEnd, currentPeriodEnd, pastDueSince, provider } | null`); `PaymentsService.subscriptionEvent(ev)` called from `webhook`.
- [ ] Tests (fake indexx Pay messages through `svc.webhook`): activated on Free → plan pro, paid-until = period end, a month of credits, payment row; renewed retried → extended once; plan_changed pro→plus → plus with extra credits; plan_changed down → plan lowered, credits unchanged; past_due → paid-until ≥ due + 14 days; cancelled → access unchanged, status shown; ended → Free now; a message for another subscription id than the workspace's current one changes nothing.
- [ ] Run, fail, implement, pass, commit.

### Task 3: routes and billing summary
**Files:** `src/billing/payments.service.ts`, `src/billing/billing.controller.ts`, `src/billing/billing.service.ts`, `src/billing/billing.dto.ts`, tests in `src/billing/indexxPay.subscriptions.spec.ts` and `billing.service.spec.ts`
**Produces:** `POST /billing/subscription { plan, interval, returnTo? } → { url }` (409 `already_subscribed`); `POST /billing/subscription/manage → { url }`; summary `subscriptions: boolean` and `subscription: { status, plan, interval, renewsOn, endsOn, paymentDue } | null`.
- [ ] Tests: subscribe on Free sends no `startAt`; while paid up on prepaid sends `startAt` = paid-until; a live subscription refuses a second; manage returns the portal URL; summary shows the block.
- [ ] Run, fail, implement, pass, `npx tsc --noEmit`, commit.

### Task 4: billing page (frontend)
**Files:** `src/components/billing/checkout.ts`, `PlansView.tsx`, `BuyPlanDialog.tsx`, `BillingView.tsx`
- [ ] "Subscribe: renews automatically" next to the pay button when `subscriptions` is true and there is no live subscription; status line and "Manage plan" when subscribed.
- [ ] `npx tsc --noEmit`, lint, build, commit.

### Task 5: on test
- [ ] Switch off the two hand-made test plans (`personal`, `plus`) on jackai-test.
- [ ] With the user's OK: deploy the backend test process, push the frontend `test` branch; the user subscribes with 4242; advance the Stripe test clock; check credits and history.
