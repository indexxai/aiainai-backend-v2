# Jack: plans that renew through indexx Pay (test site first)

Approved 16 Dec 2026 ("keep both and build it on jack test").

## Why
indexx Pay now runs subscriptions (card through Stripe, PayPal through PayPal, reminders for bank/Zelle/wire/USDT, 14-day grace, a shopper manage page). Jack sells plans as one payment per term only. Jack gains auto-renew without its own Stripe subscription code.

## Goals
- Each paid plan can be bought two ways: **Pay once** (today's prepaid, unchanged) or **Subscribe** (renews automatically through indexx Pay).
- Jack turns indexx Pay's plan messages into access and credits, the same way a prepaid payment does today.
- A subscriber manages the plan on indexx Pay's manage page, reached from Jack's billing page.

## Non-goals
- No change to live jackai.si, nor to prepaid buying.
- No Stripe subscriptions inside Jack. Existing prepaid users are not migrated.
- Plan changes happen on indexx Pay's manage page, not in Jack.

## Decisions
- **indexx Pay plans:** four, one per plan and term: `pro-month` $20, `plus-month` $50, `pro-year` $200, `plus-year` $500. Named as users see them: pro is "Jack Plus" and plus is "Jack Power" (UI names since 9 Dec). Registered with `PUT /plans/:planKey` before the first sign-up. Plan changes work between plans of the same term.
- **Customer:** `merchantCustomerRef` is the workspace id.
- **Already paid up on prepaid:** the subscription starts when the prepaid days end (`startAt` = paid-until). Nobody pays twice for the same days.
- **Already subscribed:** a second sign-up is refused; the person gets "Manage plan" instead.
- **Messages to access:**

  | Message | What Jack does |
  |---|---|
  | `subscription.activated`, `subscription.renewed` | Applies the charge like a prepaid term (start, or extend the same plan), with paid-until = indexx Pay's period end. Records the payment in Jack's history. |
  | `subscription.plan_changed` | Up (Plus → Power): Power now, with the extra credits for the rest of this month. Down: the lower plan from now (it only arrives at a renewal). |
  | `subscription.past_due` | Keeps access through the 14 days: paid-until is at least 14 days after it fell due. |
  | `subscription.cancelled` | Nothing changes until paid-until. |
  | `subscription.ended` | Back to Free now. |

  Every message also updates the subscription shown on the billing page (status, renews or ends on, payment due).
- **Billing page:** each plan card has "Subscribe: renews automatically" next to today's pay button. A subscriber sees a status line ("Renews 16 Jan", "Ends 16 Jan", "Payment due") and "Manage plan", which opens the indexx Pay manage page.
- **Subscriptions only when indexx Pay takes Jack's payments** (its key is set). With Stripe or the sample checkout the button doesn't show.

## Left to the builder
Field names, the summary's shape, button styling, where the status line sits.
