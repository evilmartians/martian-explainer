# Changes nobody asked for

One: order totals are now formatted with two decimals in the orders table. It looks intended, but it is a visible change that no comment asked for.

---

@diff src/ui/OrderRow.tsx:13

`toFixed(2)` assumes every currency has two decimals and ignores the user's locale; elsewhere the project formats money with a helper, if it has one, and this should probably use it.
