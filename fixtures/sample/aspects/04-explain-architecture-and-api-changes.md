# Explain architecture and API changes

The public surface of `src/api/orders.ts` grows by one type (`OrderStatus`), one optional parameter on `listOrders`, and one new function `cancelOrder`. The UI row now imports a mutating function directly, which is the first place a presentational component calls the API without going through its parent.

---

`listOrders(customerId, status?)` is backwards compatible: existing callers pass one argument and get all orders as before.

@diff src/api/orders.ts:12-21

`cancelOrder` is a write operation living next to the read, in the same module. Up to now `orders.ts` only read; if more writes follow (pay, refund) this file becomes the orders service and probably deserves a split.

@diff src/api/orders.ts:23-26

On the UI side `OrderRow` imports `cancelOrder` itself instead of receiving an `onCancel` prop. It keeps the parent simpler but ties the row to the API module; the `onChange` callback is the compromise that lets the parent still own the data.

@diff src/ui/OrderRow.tsx:1-8
