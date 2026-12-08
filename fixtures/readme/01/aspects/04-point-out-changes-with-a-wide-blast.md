# Point out changes with a wide blast radius

- [Recalculation of saved posts now deletes them](#recalculation-of-saved-posts-now-deletes-them): the function that every feed reading change, feed move and filter edit calls now deletes unread posts that a `delete` filter matches, and only the filter popup shows a count first. A wrong scope query or a wrong answer from a term deletes saved posts for good, across a whole category, account or all feeds at once.

- [Filters of every scope run on every new post](#filters-of-every-scope-run-on-every-new-post): refresh now asks category, account and global filters too, including for the user’s own posts in an account timeline, so a single global `delete` filter acts on every feed and every account.

---

## Recalculation of saved posts now deletes them

Before this change `recalcPosts` only moved posts between Read now and Read later. Now it removes them from the store, and there is no trash to restore them from.

@diff core/post.ts:22-36

It is called from `addFilter` with the filter’s scope, so `{}` walks every unread post. Check `postsIn` for each kind of scope, and that a term which answers `undefined` never ends in a deletion.

@diff core/filter.ts:34-40

## Filters of every scope run on every new post

A post deleted on refresh is never saved, so the user cannot find out afterwards what a filter removed.

@diff core/refresh.ts:8-12

There is a test for a global filter on two feeds; there is none for an account timeline.

@diff core/test/refresh.test.ts:17-23
