# The orders API

> How orders are listed by status and cancelled.

@slice src/api/orders.ts

`listOrders` takes an optional status, and `cancelOrder` is new. It changes only an order that is still `pending`; for any other order the update matches no row, and the caller is not told.

@diff src/api/orders.ts:23-26

| Status | Can be cancelled |
| --- | --- |
| `pending` | yes |
| `paid` | no: refunds are not supported yet |
| `cancelled` | no |
