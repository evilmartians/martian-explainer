# Explain UI changes and how to see them

There are three new visible parts. A **Filters** item is added under Settings in the navbar, between Posts and Categories, and opens a page with filters for all feeds. A **Filters** section with **Add filter** appears at the bottom of the feed settings popup (the Settings button next to a feed’s name), the category popup (from the Categories page) and the account popup (Settings → Accounts). Each opens a new **filter popup**: a query field with the parse error under it, a note with **Copy AI prompt**, the Delete/Read now/Read later action, the number of unread posts the filter will delete or move, and Save.

![The filter popup with a query which deletes sponsored posts](media/filter-popup.png)

---

The navbar item needs no state: it is always there.

@diff web/main/navbar.svelte:8

The page lists filters for all feeds. To see a row, add a filter there first; a fresh profile shows only the explanation and **Add filter**.

@diff web/pages/filters.svelte:9-15

The popup counts the affected posts 300 ms after the last change of the query or the action. To see a number above zero, subscribe to any feed with unread posts and type a word from one of them in quotes.

@diff web/popups/filter.svelte:24-29
