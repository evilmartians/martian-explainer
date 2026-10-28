# How the review comments were addressed

Of the three comments, two were addressed and one was pushed back on. The request to report when nothing was cancelled and the request for a confirmation are both in. Building the list query from strings is unchanged: the agent argued it is safe and suggested a separate change for the query builder.

---

The first comment asked that only pending orders can be cancelled and that the UI learns when nothing happened.

@thread 01/1

Addressed. The update was already limited to pending orders; `cancelOrder` now returns whether it updated a row, and the doc comment states the rule about paid orders that used to be a TODO. It switched from `db.query` to `db.execute` to get the row count, which is worth a glance: nothing else in the file uses `execute`.

@diff src/api/orders.ts:23-31

The row then tells the customer when the order could not be cancelled:

@diff src/ui/OrderRow.tsx:7

The second comment asked not to build SQL from strings.

@thread 01/4

Not addressed, pushed back on in the thread. `listOrders` is untouched in this round. The reasoning holds (only constant fragments are joined, values go through parameters), but the reviewer asked for the change, so this needs a decision rather than silence.

The third comment asked for a confirmation before cancelling.

@thread 01/7

Addressed with the browser's `confirm()` dialog; declining returns before anything is sent.

@diff src/ui/OrderRow.tsx:6
