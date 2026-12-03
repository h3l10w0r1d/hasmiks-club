# Ameriabank vPOS integration — how it works, and every bug we hit

## Read this first: it was not bug-free

The honest version of the story, because the useful lessons are all in the
failures:

- The integration shipped on **2026-07-04** (`e69a8c7`, replacing Stripe) and
  was **broken in production the same day, twice** — real cards were charged
  and our callback recorded them as `declined`.
- A **third** bug (2026-07-16, `1bfffc1`) made guest-ticket and gift checkout
  return 502 while membership checkout worked fine.
- A **fourth** (2026-08-22, `11707f9`) took down *every* package checkout with
  a `TypeError` — that one was introduced while adding promo codes on top of
  the payment flow, not by the bank integration itself.

What the integration *does* have is a set of defensive patterns that were each
bought with one of those outages. This document explains the architecture, then
each bug, its root cause, and the rule it produced — so the next change to a
payment path doesn't re-earn the same lesson.

Every rule below is load-bearing. None of it is style.

---

## 1. The moving parts

| File | Role |
| --- | --- |
| `app/core/ameriabank.py` | The only place that talks to the bank. Thin REST client + status normalization + order-ID allocation. |
| `app/routers/packages.py` | **Live** checkout: credit packages. Two payment paths (bound card / hosted page). |
| `app/routers/gift.py` | Gift-card purchase → hosted page. |
| `app/routers/events.py` | One-time guest tickets → hosted page. |
| `app/routers/payments.py` | **SUPERSEDED** (recurring subscriptions). Not registered in `main.py`; kept as a rollback reference. Read it for history, don't copy from it. |
| `app/core/payment_log.py` | Append-only audit log of every bank interaction, one table per flow. |
| `app/core/promo.py` | Promo-code evaluation. Decides the amount *before* it reaches the bank. |

All bank calls are plain JSON `POST`s to
`{AMERIABANK_BASE_URL}/api/VPOS/{Function}`.

### Config (`app/core/config.py`)

```
AMERIABANK_CLIENT_ID / _USERNAME / _PASSWORD   credentials (env only, never in code)
AMERIABANK_BASE_URL        default is the TEST host (servicestest.ameriabank.am)
AMERIABANK_CURRENCY        "051" (AMD)
AMERIABANK_TEST_MODE       default True  <-- see the go-live checklist
AMERIABANK_TEST_AMOUNT     10 AMD, mandated by the bank's test environment
AMERIABANK_ORDER_ID_START / _END   30364001-30365000, the range the bank issued us
AMERIABANK_*_BACK_URL      BackURL per flow (backend callback, NOT a frontend route)
AMERIABANK_*_SUCCESS_URL / _CANCEL_URL   where our callback finally sends the browser
```

Each flow has its **own** `BACK_URL` / `SUCCESS_URL` / `CANCEL_URL` triple
(`_BACK_URL`, `_GUEST_*`, `_GIFT_*`, `_PACKAGE_*`). A new flow needs its own set
— reusing another flow's `BackURL` sends the buyer to a callback that will look
up their payment in the wrong table and find nothing.

### Tables

Four payment-bearing tables, all with the same payment-tracking shape
(`order_id`, `payment_id`, `status`, `response_code`, `response_message`,
`card_number`, `approval_code`, `rrn`): `ameria_payments` (legacy),
`guest_tickets`, `gift_cards`, `member_packages`. Each has a matching
`*_log` table written by `payment_log.py`.

`member_packages` doubles as the **credit ledger** (`credits_remaining`), which
is why a bug in that row's construction is a hard outage rather than a
reporting glitch.

---

## 2. The two payment paths

### A. Hosted payment page (`init_payment` → redirect)

Used for: packages with no saved card, gifts, guest tickets.

```
POST /packages/checkout
  ├─ validate the package exists, isn't comingSoon
  ├─ reject a duplicate "started" row from the last 60s
  ├─ evaluate the promo code  -> amount
  ├─ INSERT row (status="started", amount, snapshotted event_count/validity)
  ├─ order_id = ameriabank.next_order_id(db)   # globally unique, see §3.4
  ├─ InitPayment(order_id, charge_amount(amount), description, back_url, card_holder_id)
  │     └─ ResponseCode must == 1 (INTEGER)    # see §3.1
  ├─ store PaymentID
  └─ return {mode: "redirect", url: payment_page_url(payment_id, lang)}

buyer enters card on the bank's page
          ↓
GET/POST {AMERIABANK_PACKAGE_BACK_URL}   = /packages/callback
  ├─ find our row by PaymentID, else by OrderID
  ├─ GetPaymentDetails(payment_id)        # verify, never trust the redirect
  ├─ status = status_from_details(details); is_paid = status in PAID_STATUSES
  ├─ if paid: _credit_package(row), activate membership, burn the promo once
  └─ 302 to SUCCESS_URL or CANCEL_URL with ?package=success|failed
```

### B. Bound card (`make_binding_payment`, synchronous)

Used for: packages bought by a member who already has
`binding_active and card_holder_id`. No redirect at all — the charge resolves
inside the request and `/checkout` returns `{mode: "instant", success: true|false}`.

The binding is created as a side effect of path A: passing `CardHolderID` to
`InitPayment` registers the card, and the callback sets
`user.binding_active = True` **only if the bank actually returned a
`BindingID`** — some issuers don't support it. A missing `BindingID` must not
fail the payment; it just means the next purchase goes through path A again.

`PaymentType` for every binding function is `6` (`_BINDING_PAYMENT_TYPE`).

> The frontend must handle **both** shapes from `/packages/checkout`:
> `mode: "redirect"` (open `url`) and `mode: "instant"` (already done — show the
> result). A client that only looks for `url` silently does nothing for every
> member with a saved card.

---

## 3. The rules that keep it correct

### 3.1 The bank has two different success conventions

```
InitPayment        ResponseCode is an INTEGER, success == 1
everything else    ResponseCode is a STRING,  success == "00"
```

`ameriabank.py` deliberately does **not** normalize this away — callers need the
raw `ResponseMessage` to display either way. So:

- `InitPayment` → `resp.get("ResponseCode") == 1`
- `ConfirmPayment` / `CancelPayment` / `RefundPayment` →
  `ameriabank.is_success_code(...)`, **never** `== "00"` (§4.1)
- anything with an `OrderStatus` → `status_from_details()` / `is_paid()`

### 3.2 Never decide "paid" from a string match — use `status_from_details()`

Payment state lives in `OrderStatus` (Table 2), and the live API returns it as a
**string** (`"2"`), not the integer the docs imply. `status_from_details()`
(`ameriabank.py:169`) coerces it and falls back to the named `PaymentState`
(`"payment_deposited"` → `deposited`).

```python
_ORDER_STATUS_LABELS = {0: "started", 1: "approved", 2: "deposited", 3: "void",
                        4: "refunded", 5: "autoauthorized", 6: "declined"}
PAID_STATUSES = {"deposited", "autoauthorized"}
```

`PAID_STATUSES` excludes `approved` on purpose: for our single-step
immediate-capture payments, `approved` is an uncaptured two-step hold — money
has not moved. Treating it as paid would give away credits for free.

This set is also the definition of "a real purchase" in queries elsewhere
(`_credits_available`, `_paid_guest_count`, `my_packages`). Change it and you
change what counts as revenue.

### 3.3 Verify before you trust — always

The `BackURL` callback is **the buyer's browser**, hitting a public, unsigned
URL with whatever query string it carries. It is a *notification that something
happened*, not evidence of payment. Every callback therefore re-fetches the
truth server-to-server with `GetPaymentDetails(payment_id)` and decides from
that alone. Nothing in the redirect's params ever reaches a status field.

Anyone can `curl` these callback URLs. That must be harmless — and it is, as
long as this rule holds.

### 3.4 `OrderID` must be unique across *all* flows

Ameriabank requires globally unique order IDs regardless of which local table
tracks them, so `next_order_id()` (`ameriabank.py:192`) takes the max across
`ameria_payments`, `guest_tickets`, `gift_cards` **and** `member_packages`, and
floors it at `AMERIABANK_ORDER_ID_START`.

**Adding a fifth payment-bearing table means adding it to `next_order_id()`.**
Miss it and you get duplicate-OrderID rejections that look random, because they
only occur once the two sequences collide.

In test mode the function also refuses to exceed `AMERIABANK_ORDER_ID_END`
rather than quietly using an ID outside the range the bank issued.

### 3.5 Credit from your own snapshot, never from the bank's numbers

`_credit_package()` (`packages.py:122`) grants
`row.event_count + row.bonus_credits` — values snapshotted into the row at
checkout time from the admin package config. It never reads the amount the bank
echoes back.

Two reasons, both real:

1. In test mode we deliberately send the **wrong** amount (10 AMD), so
   bank-reported amounts are meaningless there.
2. The admin can edit or delete a package config entry at any time. Credits
   already sold must not change retroactively.

Same principle for promo codes: `member_packages` stores `promo_code`,
`discount_amount` and `bonus_credits` as a snapshot, because the promo row stays
editable and deletable afterwards.

### 3.6 Callbacks are not once-only — every side effect must be idempotent

The redirect can legitimately hit a callback more than once (double-click,
back/forward, the bank's own retry). Writing `status` and `credits_remaining`
again is harmless because both are assignments, not increments — that is why
`_credit_package` **sets** `credits_remaining` rather than `+=`.

Everything non-assignment is guarded by `was_already_paid`:

```python
was_already_paid = row.status in ameriabank.PAID_STATUSES
...
if not was_already_paid:
    _finalize_promo(db, row)                # or the analytics event
```

and `_finalize_promo` is *additionally* guarded by an existence check on
`PromoRedemption.member_package_id`, so a promo use can never be burned twice
for one purchase even if `was_already_paid` is wrong. Analytics events are
guarded too — firing `package_purchased` on every callback double-counts revenue
in Brevo.

Rule: **anything that increments, sends, emails or consumes goes behind the
transition check. Only idempotent assignments live outside it.**

### 3.7 Test mode must be honored in every flow: `charge_amount()`

The bank's test environment rejects any amount other than `AMERIABANK_TEST_AMOUNT`.
`ameriabank.charge_amount(real_amount)` returns the test amount in test mode and
the real price when live. Every `init_payment` / `make_binding_payment` call site
passes its amount through it (§4.3).

Note the split that follows: **the row stores the real price, the bank is sent
`charge_amount(...)`.** Never persist the charge amount — reporting would show
10 AMD for every sale.

### 3.8 `Description` must be plain ASCII

The hosted payment page HTML-escapes `Description` but never decodes the
entities when rendering it back, so a Unicode em dash shows up on the payment
page literally as `&mdash;`. `packages.py` uses `-`:

```python
description = f"Hasmik's Club package - {package['nameEn']} - {current_user.email}"
```

### 3.9 Never log credentials

`log_payment_event()` takes a **minimal dict the caller builds for debugging** —
deliberately not the literal payload sent to the bank, so `ClientID` /
`Username` / `Password` can never be persisted into a log table. Keep that
convention when adding a call site; don't "simplify" it by passing the real
payload.

### 3.10 The server decides the price, always

`/packages/promo/preview` exists only to *show* a member what a code is worth.
Checkout re-runs `promo_core.evaluate()` from scratch and ignores anything the
client echoes back. Both call the same function so the quoted and charged prices
cannot drift. Likewise `comingSoon` is enforced **server-side** in `/checkout`
(`400 This package isn't on sale yet`), not merely hidden in the UI — a hidden
button is not a guard.

---

## 4. The bugs, in the order we hit them

### 4.1 `5afe9e6` — real payments recorded as declined (exact `"00"` match)

**Symptom:** a live test checkout charged the card successfully; our callback
recorded `declined` and sent the buyer to the cancel URL.

**Root cause:** the callback checked `ResponseCode == "00"`. The bank sometimes
formats that field as `"00 : Payment Successfully Completed"`, so an exact match
fails on a genuine success.

**Fixes:** read `OrderStatus` instead of string-matching `ResponseCode`; added
`is_success_code()` (prefix match) for the endpoints that return no
`OrderStatus`. The admin refund/cancel endpoints had the identical bug.

**Rule:** §3.1, §3.2. Never equality-match a bank-formatted string field.

> Shipped alongside: `AMERIABANK_SUCCESS_URL`/`CANCEL_URL` defaulted to a domain
> with no DNS record at all (NXDOMAIN). A code default can't override an env var
> already set in Render — check both.

### 4.2 `dde289a` — *still* marked declined (`OrderStatus` is a string)

**Symptom:** same as 4.1, after the 4.1 fix.

**Root cause:** the new check was `order_status in {1, 2, 5}` with integers, but
`GetPaymentDetails` returns `"OrderStatus": "2"`. `"2" != 2`, so every success
fell through to `declined` and membership never activated. Captured live:
`"OrderStatus": "0", "PaymentState": "payment_started"`.

**Fix:** `status_from_details()` / `is_paid()` — coerce to int, fall back to the
named `PaymentState`, and define paid as `deposited|autoauthorized` only.

**Rule:** §3.2. Treat every field from the bank as a string of unknown format
until coerced. The docs' types are not the API's types.

**Lesson that generalizes:** 4.1 and 4.2 are the *same* bug class, fixed twice,
because the first fix was validated by reading the docs instead of by printing a
real captured response. Capture the actual payload once and assert against that.

### 4.3 `1bfffc1` — 502 on guest-ticket and gift checkout only

**Symptom:** membership checkout worked; one-time tickets and gifts returned
502. No error anywhere in our logs, because the failure was the bank's
`ResponseCode != 1`.

**Root cause:** the test-amount swap existed **inline inside the membership
checkout**. The two newer flows, written later, sent the real price
unconditionally, which the test environment rejects.

**Fix:** extracted `ameriabank.charge_amount()` and routed all flows through it.

**Rule:** §3.7, and the broader one — **a payment rule that lives inline in one
router is a bug waiting for the next flow.** Anything the bank requires belongs
in `ameriabank.py` where every caller gets it for free. This is why
`next_order_id`, `charge_amount`, `status_from_details`, `is_paid` and
`PAID_STATUSES` all live there rather than in the routers.

### 4.4 `11707f9` — every package checkout crashed (model/migration drift)

**Symptom:** 500 on *all* package checkouts, promo code or not:

```
TypeError: 'promo_code_id' is an invalid keyword argument for MemberPackage
```

**Root cause:** migration `0032` added `promo_code_id`, `promo_code`,
`discount_amount`, `bonus_credits` to `member_packages`, but the columns were
never declared on the `MemberPackage` ORM model. The database was correct; the
model was not. `MemberPackage(...)` with those kwargs therefore raised before
any bank call. Not a bank bug at all — an ORM bug in payment code.

**Fix:** declare the four columns on `app/models/member_package.py`.

**Why it reached production:** my testing covered promo evaluation, the admin
CRUD and the preview endpoint — but never `checkout_package` itself, because
that path needs Ameriabank credentials. The one untested path was the one that
broke.

**Rules:**

1. **A migration and its model change in the same commit.** A column in Alembic
   that isn't on the model is a latent `TypeError` on the first insert.
2. **Test the actual entry point, not its helpers.** "Needs bank credentials" is
   not a reason to skip it — it's a reason to stub the bank (§5).

---

## 5. How to verify a change to a payment path

Missing credentials are not an excuse to leave checkout untested — that is
exactly how 4.4 shipped. Stub the bank instead.

### 5.1 Model ↔ schema drift check (cheap, catches 4.4)

After **any** migration touching a payment table, construct the model with
every column as a kwarg against a real database. One insert proves more than
reading the migration twice. Then diff all mapped tables against the live
schema:

```python
from sqlalchemy import inspect
insp = inspect(engine)
for table, model in Base.metadata.tables.items():
    live = {c["name"] for c in insp.get_columns(table)}
    mapped = {c.name for c in model.columns}
    if mapped - live or live - mapped:
        print(table, "mapped-only:", mapped - live, "db-only:", live - mapped)
```

### 5.2 Stub the bank, exercise the real endpoint

Monkeypatch the three functions `/checkout` reaches — no credentials, no
network, and `AMERIABANK_CLIENT_ID` etc. just need to be non-empty so the
`503 not configured` guard passes:

```python
import app.core.ameriabank as ab
ab.next_order_id   = lambda db: 30364999
ab.init_payment    = lambda **kw: {"ResponseCode": 1, "PaymentID": "stub-pay-1"}
ab.payment_page_url = lambda pid, lang="en": f"https://stub/pay?id={pid}"
# bound-card path:
ab.make_binding_payment = lambda **kw: {"ResponseCode": "00", "OrderStatus": "2",
                                        "PaymentID": "stub-pay-2", "BindingID": "b1"}
# callback verification:
ab.get_payment_details  = lambda pid: {"ResponseCode": "00", "OrderStatus": "2",
                                       "PaymentState": "payment_deposited",
                                       "BindingID": "b1"}
```

Return `"OrderStatus": "2"` as a **string** — a stub returning the integer `2`
would have let 4.2 pass.

### 5.3 The checklist every payment change must clear

- [ ] `/checkout` with no bound card → `mode: "redirect"` and a usable URL
- [ ] `/checkout` with `binding_active` → `mode: "instant"`, `success: true`
- [ ] callback with a paid `GetPaymentDetails` → credits granted, status
      `deposited`, membership active
- [ ] **callback fired twice** → credits unchanged, promo burned once, one
      analytics event
- [ ] callback with `OrderStatus: "0"` → no credits, no activation
- [ ] `GetPaymentDetails` raising `AmeriaBankError` → no crash, nothing granted
- [ ] purchase **without** a promo code → unchanged behavior
- [ ] a new payment table is wired into `next_order_id()`
- [ ] amount sent to the bank goes through `charge_amount()`; the row stores the
      real price
- [ ] `Description` is ASCII-only
- [ ] no credentials in any `log_*_event` payload

Use a throwaway Postgres + venv and `alembic upgrade head`, never the production
database.

---

## 6. Go-live checklist

`AMERIABANK_TEST_MODE` defaults to **`True`** and `AMERIABANK_BASE_URL` defaults
to the **test** host. Both must be set explicitly in Render for live payments:

- [ ] `AMERIABANK_TEST_MODE=false` — otherwise every real buyer is charged 10 AMD
- [ ] `AMERIABANK_BASE_URL` → the production vPOS host
- [ ] live `CLIENT_ID` / `USERNAME` / `PASSWORD`
- [ ] `AMERIABANK_ORDER_ID_START` / `_END` → the live range the bank issues
      (the test range 30364001–30365000 is only 1000 orders wide, and
      `next_order_id` raises once exhausted **in test mode**)
- [ ] all twelve `*_BACK_URL` / `*_SUCCESS_URL` / `*_CANCEL_URL` values point at
      real hosts — a dead domain here (§4.1) strands buyers after a successful
      payment
- [ ] run one real low-value purchase per flow (package, gift, guest ticket) and
      confirm the `*_log` table shows `init_payment` **and** `verify_callback`
      with `success=true`

Env vars set explicitly in Render always win over a code default — fixing a
default in code changes nothing in production.

---

## 7. Known open items

1. **Em dash still in three `Description` values**, contradicting §3.8:
   `gift.py:287`, `events.py:510`, `events.py:579`. Cosmetic only — buyers see
   `&mdash;` on the bank's page. `events.py` additionally interpolates
   `event.title`, which is usually Armenian, so that Description is not ASCII at
   all and may render worse. One-line fix per site.
2. **`payments.py` is dead code** (superseded, not registered). Keep it as a
   rollback reference, but do not use it as a pattern — `packages.py` is the
   current one.
3. **No automated test suite** for these paths. Everything above is a manual
   recipe; §5.2 is the obvious seed for real tests.
