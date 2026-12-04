# Explain architecture and API changes

The query language is a new module with two functions, `parseQuery` and `matchQuery`, and no dependency on the store. Everything that used to take a feed ID to find filters now takes a scope: `getFilters`, `addFilter` and `recalcPosts` accept `{ feedId }`, `{ categoryId }`, `{ accountId }`, or `{}` for all feeds.

Callers which only had a post should call `filtersForPost` instead of building the scopes themselves.

---

`getFilters(feed.id)` becomes `getFilters({ feedId: feed.id })` in every caller; the menu is one of them.

@diff core/menu.ts:11-15

Refresh no longer matches queries by itself and asks `applyFilters`, so there is one place which knows the order of scopes.

@diff core/refresh.ts:8-12
