# What changed since the last review

Small fixes, no rework. Cancelling an order now asks for confirmation first, and when the order turns out not to be cancellable any more (it was paid in the meantime) the customer is told so instead of the click silently doing nothing.

The status filter on the orders list still builds its query the same way; that comment was answered but not acted on. One unrelated cosmetic change came along: order totals are now shown with two decimals.

---

The behaviour change sits in the cancel path. The function that cancels an order used to report nothing back; it now says whether an order was actually cancelled, and its comment explains why paid orders are left alone.

@diff src/api/orders.ts:23-31

The orders table uses that answer: it asks the customer to confirm, and shows a message when nothing was cancelled.

@diff src/ui/OrderRow.tsx:5-9
