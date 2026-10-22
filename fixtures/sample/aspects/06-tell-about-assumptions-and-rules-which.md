# Tell about assumptions and rules which force non-beautiful changes

The string-built query follows the existing convention in this codebase of writing SQL inline with `db.query` rather than using a query builder, so adding one just for this filter would be the bigger inconsistency. The payments shortcut is forced by the payments service not exposing refunds yet; the TODO names that. The text-typed status column is a guess: it may be a deliberate choice to avoid Postgres enums, which are painful to extend, or just the quickest thing that worked.

---

Inline SQL with positional parameters is how every other query in `src/api` is written; there is no query builder dependency in the project. Given that, assembling the `where` array is the smallest step that keeps the module consistent.

The cancel flow has to exist in the UI before the payments service can refund, because the product wants customers to be able to cancel a pending (unpaid) order now. Since the guard only touches `pending` rows, nothing paid can be cancelled through this path, which makes the shortcut safe rather than merely tolerable.

@diff src/api/orders.ts:23-26

For the status column there is no visible rule in the code. The project has no other enum-like columns to copy from, so this is a judgement call worth asking the author about.
