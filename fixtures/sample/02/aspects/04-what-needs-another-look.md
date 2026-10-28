# What needs another look

The new failure message uses `alert()`, and the confirmation uses `confirm()`: both are blocking browser dialogs that the rest of the UI may not use. And `db.execute` is new to this file; check that it exists on the database client and returns `rowCount`, since the old code only used `db.query`.

---

@diff src/ui/OrderRow.tsx:6-7

@diff src/api/orders.ts:29-30

If `execute` returns something else, `rowCount > 0` is always false and every cancel shows "This order can no longer be cancelled." even though the order was cancelled.
