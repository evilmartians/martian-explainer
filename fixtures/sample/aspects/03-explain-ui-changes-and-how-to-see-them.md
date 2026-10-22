# Explain UI changes and how to see them

The orders table gets two new columns: the status as plain text and, for pending orders only, a Cancel button. Clicking Cancel flips the order to `cancelled` and reloads the list, so the button disappears and the status text changes.

To see it: open any customer's orders page; every existing order is `pending` after the migration, so every row has the button.

---

The row component renders the status and the button; the button is only present for `pending` orders, so there is no disabled state to style.

@diff src/ui/OrderRow.tsx:10-15

The row now takes an `onChange` callback and calls it after `cancelOrder` resolves. The parent is expected to refetch the list; the row does not update itself optimistically, so on a slow connection the button stays clickable until the reload lands.

@diff src/ui/OrderRow.tsx:4-8

The `<tr>` also carries a `order-<status>` class. Nothing styles it yet (the only stylesheet in the area, `legacy.css`, was deleted), so the class is a hook for later.
