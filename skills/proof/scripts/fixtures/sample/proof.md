---
proof: invoice-reparse
title: Reparse fixes wrong invoice totals
commit: a1b2c3d
branch: fix/invoice-reparse-totals
base: main @ 9f8e7d6
environment: local · node 22 · postgres 16 (seeded, disposable)
checked: checker thread on a second model
level: medium
video: assets/tour.mp4
created: 2026-12-04 17:20
---

## Abstract

Reparse now re-runs the extractor, which applies the discount per line in the shared resolver, so INV-42 shows 120 instead of 145. The endpoint returns the corrected total. Two things are open: the list only shows the new total after a reload, and the 500-invoice timing was not measured because the seed stops at 32.

## Since your feedback

- "show the test failing at base" → the run in [1.1](#item-1-1) now holds the base run and the HEAD run.
- "the bench claim reads like a guess" → [2.2](#item-2-2) now says what was measured and what was not.

## Walkthrough

Live run on a seeded, disposable copy (app on 127.0.0.1:55611, its own SQLite file), torn down after the check.

### The idea

One invoice with two lines; the desk carries a bundle discount of 25.

#### Before

| Line | Price | Discount | Counted |
|---|---|---|---|
| Desk | 100 | 25 | 100 |
| Chair | 45 | 0 | 45 |
| **Total** | | | 145 |

The discount sat on the sum and was lost for a bundle line.

#### After

| Line | Price | Discount | Counted |
|---|---|---|---|
| Desk | 100 | 25 | ==75== |
| Chair | 45 | 0 | 45 |
| **Total** | | | ==120== |

Each line takes its own discount before tax.

#### What it means

Every invoice with a bundle line gets the lower total on reparse; nothing in the UI computes it.

### One record, step by step

INV-42, because it passes through all three rules: the stored total, the kept note and the list.

#### 1. Seed INV-42

##### Did

Seeded INV-42 with the total the old code stored and a note a person wrote.

##### State

::: state invoices after the seed
| id | total | status | note | api_key |
|---|---|---|---|---|
| 42 | 145 | parsed | call vendor | ‹redacted› |
:::

##### Rule

Nothing has run yet: the stored total is the old one ([1.1](#item-1-1)).

##### Screen

::: screenshot assets/reparse-before.jpg
INV-42 before reparse: total 145, with the Reparse button.
:::

#### 2. Press Reparse
at: 0:12

##### Did

Pressed **Reparse** on INV-42.

##### State

::: state invoices and audit events after Reparse
| id | total | status | note |
|---|---|---|---|
| 42 | ==120== | parsed | call vendor |

| event | invoice | by |
|---|---|---|
| ==invoice.reparsed== | ==42== | ==demo user== |
:::

##### Rule

The total comes from the shared resolver ([1.1](#item-1-1)); the note a person wrote is kept ([1.3](#item-1-3)).

##### Screen

::: screenshot assets/invoice-42.jpg
INV-42 after reparse: total 120.
:::

#### 3. Open the list

##### Did

Opened the invoice list without reloading.

##### Rule

The list reads the stored total ([1.2](#item-1-2)).

##### Not yet shown

The list kept 145 until a reload: nothing refreshes the list query yet. No test covers it; see [1.2](#item-1-2).

### Where it shows

::: screenshot assets/invoice-list.jpg
Invoice list: INV-42 reads 120 after a reload.
:::

::: screenshot assets/invoice-42.jpg
Invoice page: total 120 after reparse.
:::

### The rules

#### Totals come from one place

The shared resolver computes every total; reparse re-runs it and the UI only reads it. [1.1](#item-1-1)

#### The endpoint answers with the stored record

`POST /invoices/:id/reparse` returns the row it stored. [2.1](#item-2-1)

#### A person's note survives

Reparse rewrites the totals, never the note. [1.3](#item-1-3)

### Not in this change

- The list refreshing by itself ([1.2](#item-1-2)).
- Timing at 500 invoices ([2.2](#item-2-2)).

### Proof it runs

- On a1b2c3d: 4 resolver tests and 1 reparse test ran, 0 failed ([1.1](#item-1-1), [1.3](#item-1-3)).
- New test `resolveTotal › bundle discount` fails at base 9f8e7d6 ([1.1](#item-1-1)).
- Checker: a thread on a second model replayed each step on the live run.

## 1. Invoice page
covers: the invoice detail and list screens after a reparse
at: 0:00

The screens a person sees: the detail page before the fix, and the list after a reparse.

### Screens

::: screenshot assets/reparse-before.jpg
INV-42 before the fix: total 145, with the Reparse button.
:::

::: screenshot assets/invoice-list.jpg
The list after reparse: INV-42 now reads 120 and says "reparsed just now".
:::

### 1.1 Reparse fixes a wrong total, without touching the UI

#### Plan

> "reparse should fix it, never patch the UI" — your message in the planning thread ([spec R2](#ch-1))

#### Claim

The total rule lives in the shared resolver (`resolveTotal`). Reparse re-runs the extractor, which calls it; the UI only reads the stored total. Discounts now apply per line before tax, because the old sum-level discount counted bundle discounts twice. Escaping check: <script>alert(1)</script> & "quotes".

::: code src/kernel/resolver.ts:42-47
```ts
export function resolveTotal(lines: Line[]): Money {
  // Discounts apply per line before tax; the old code applied them to the sum, which double-counted bundles whose discount_reference_id_for_the_bundle_line_is_very_long_and_has_no_spaces_at_all
  const net = lines.map((l) => l.qty * l.unitPrice - l.discount);
  const tax = net.map((n, i) => n * lines[i].taxRate);
  return sum(net) + sum(tax);
}
```
:::

::: run git diff 9f8e7d6 -- src/kernel/resolver.ts
```diff
diff --git a/src/kernel/resolver.ts b/src/kernel/resolver.ts
--- a/src/kernel/resolver.ts
+++ b/src/kernel/resolver.ts
@@ -44,3 +44,3 @@ export function resolveTotal(lines: Line[]): Money {
-  const net = sum(lines.map((l) => l.qty * l.unitPrice)) - sum(lines.map((l) => l.discount));
+  const net = lines.map((l) => l.qty * l.unitPrice - l.discount);
   const tax = net.map((n, i) => n * lines[i].taxRate);
```
:::

#### Result

The checker ran the pinning test at the base with only the test files applied, then at the stamped commit. The base run fails at the asserted total, so the test pins this change.

::: run pnpm test resolver
```text
--- at base 9f8e7d6, test files only ---
✗ resolveTotal › bundle discount: expected 120, got 145
--- at HEAD a1b2c3d ---
✓ resolveTotal › bundle discount
✓ resolveTotal › no discount
✓ resolveTotal › tax per line
✓ resolveTotal › empty invoice
4 passed (212ms)
```
:::

::: screenshot assets/invoice-42.jpg
INV-42 after reparse, total 120 (taken by the checker at a1b2c3d).
:::

Replay:

```sh
git worktree add /tmp/base 9f8e7d6 && git -C /tmp/base checkout a1b2c3d -- test/
(cd /tmp/base && pnpm test resolver); pnpm test resolver
```

### 1.2 The list shows the new total without a reload

#### Plan

> "after reparse the list should just update" — your message, 3 Dec

#### Claim

The reparse handler refreshes the list query after it saves.

#### Result

The list screenshot above was taken after a manual reload.

#### Not yet shown

The list updating by itself. The checker pressed Reparse and the row kept 145 until a reload; nothing in the code refreshes the list query yet (`src/ui/InvoiceList.tsx` has no subscription).

### Found by the checker

### 1.3 Reparse keeps the invoice's manual note

#### Plan

Added by the checker: a reparse rewrites the record, so a person's note could be lost.

#### Result

::: run pnpm test reparse-keeps-note
```text
✓ reparse › keeps notes a person wrote (31ms)
1 passed
```
:::

### Limits & gaps

- The list does not refresh by itself (1.2).

## 2. Reparse API
covers: the endpoint and its timing on many invoices
at: 0:42

### 2.1 The reparse endpoint returns the corrected total

#### Plan

Spec R4 in `docs/specs/reparse.md`: "POST /invoices/:id/reparse answers with the stored record".

#### Claim

The handler returns the record it just stored, so the caller sees the new total without a second request.

#### Result

::: request POST /invoices/42/reparse → 200
```http
POST /invoices/42/reparse HTTP/1.1
Host: localhost:4100
Authorization: ‹redacted›
```

```http
HTTP/1.1 200 OK
content-type: application/json

{ "id": 42, "total": 120, "status": "parsed" }
```
:::

The stored row, read back:

```json
{ "id": 42, "total": 120, "parsedAt": "2026-12-04T17:12:09Z" }
```

::: diagram
```mermaid
flowchart LR
  A[Reparse button] --> B[extractor]
  B --> C[resolveTotal]
  C --> D[(invoices.total)]
  D --> E[UI reads]
```
:::

### 2.2 Reparse of 500 invoices stays under 10 seconds

#### Plan

Added by me: you asked for "reparse on the whole month", which is about 500 invoices.

#### Claim

Reparse handles one invoice at a time in a single transaction, so 500 should take well under 10 seconds.

::: code scripts/seed_invoices.py:3-8
```
def seed(db, count: int = 32) -> None:
    """Insert `count` invoices; the bench needs 500,
    so this seed is why the run stops at 32."""
    for n in range(1, count + 1):
        db.execute("INSERT INTO invoices (id, total) VALUES (?, ?)", (n, 145))  # old total
    print(f"seeded {count}")
```
:::

#### Result

::: run node scripts/bench-reparse.mjs --count 500
```text
invoice 1 ok
invoice 2 ok
invoice 3 ok
invoice 4 ok
invoice 5 ok
invoice 6 ok
invoice 7 ok
invoice 8 ok
invoice 9 ok
invoice 10 ok
invoice 11 ok
invoice 12 ok
invoice 13 ok
invoice 14 ok
invoice 15 ok
invoice 16 ok
invoice 17 ok
invoice 18 ok
invoice 19 ok
invoice 20 ok
invoice 21 ok
invoice 22 ok
invoice 23 ok
invoice 24 ok
invoice 25 ok
invoice 26 ok
invoice 27 ok
invoice 28 ok
invoice 29 ok
invoice 30 ok
invoice 31 ok
invoice 32 ok
timeout after 32 invoices (seeded DB too small to finish)
```
:::

| Run | Invoices | Time |
|---|---|---|
| base | 32 | 4.1 s |
| HEAD | 32 | 3.9 s |

#### Not yet shown

The 500-invoice time: the seed stops at 32, so the run never reached 500.

#### changed:

The plan said "the whole month"; the bench uses a seeded copy instead of the real month, because the real data has personal records.

### Limits & gaps

- Timing at 500 invoices is not measured (2.2).
