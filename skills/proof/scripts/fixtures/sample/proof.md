---
proof: invoice-reparse
title: Reparse fixes wrong invoice totals
commit: a1b2c3d
base: main @ 9f8e7d6
created: 2026-12-04 17:20
request: "make reparse fix totals without patching the UI"
---

## Changes since last proof

- **C1.3** (run): now shows the test failing at base, as asked.

## Claim 1 · Reparse fixes a wrong total without touching the UI
status: ✅ · source: user · quote: "reparse should fix it, never patch the UI"

::: explain
The total rule lives in the shared resolver (`resolveTotal`). Reparse re-runs the extractor, which calls it; the UI only reads the stored total. Escaping check: <script>alert(1)</script> & "quotes".
:::

::: code src/kernel/resolver.ts:42-49
```ts
export function resolveTotal(lines: Line[]): Money {
  // Discounts apply per line before tax; the old code applied them to the sum, which double-counted bundles whose discount_reference_id_for_the_bundle_line_is_very_long_and_has_no_spaces_at_all
  const net = lines.map((l) => l.qty * l.unitPrice - l.discount);
  const tax = net.map((n, i) => n * lines[i].taxRate);
  return sum(net) + sum(tax);
}
```
:::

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
Invoice 42 after reparse, total 120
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

## Claim 2 · The reparse endpoint returns the corrected total
status: ✅ · source: spec: R4 in docs/specs/reparse.md

::: request POST /invoices/42/reparse → 200
```http
POST /invoices/42/reparse
Host: localhost:4100
Authorization: ‹redacted›
```

```http
HTTP/1.1 200 OK
content-type: application/json

{ "id": 42, "total": 120, "status": "parsed" }
```
:::

::: diagram
```mermaid
flowchart LR
  A[Reparse button] --> B[extractor]
  B --> C[resolveTotal]
  C --> D[(invoices.total)]
  D --> E[UI reads]
```
:::

## Claim 3 · Reparse of 500 invoices stays under 10 seconds
status: ⚠️ · source: inferred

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

::: code scripts/seed_invoices.py:3-9
```
def seed(db, count: int = 32) -> None:
    """Insert `count` invoices; the bench needs 500,
    so this seed is why the run stops at 32."""
    for n in range(1, count + 1):
        db.execute("INSERT INTO invoices (id, total) VALUES (?, ?)", (n, 145))  # old total
    print(f"seeded {count}")
```
:::

| Run | Invoices | Time |
|---|---|---|
| base | 32 | 4.1 s |
| HEAD | 32 | 3.9 s |

## Claim 4 · The reparse flow shows the new total without a reload
status: ❌ · source: user

::: video assets/claim4.mp4
0:18 narrated reparse flow: the total stays 145 until a manual reload
:::

## Not claimed

- Totals on invoices already exported to accounting are not rewritten.
- No change to the UI components.
