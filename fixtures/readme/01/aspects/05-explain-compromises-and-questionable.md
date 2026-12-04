# Explain compromises and questionable decisions

- [The menu ignores filters of categories, accounts and all feeds](#the-menu-ignores-filters-of-categories-accounts-and-all-feeds): a filter outside one feed can move posts to Read later, but the Read later menu still lists only feeds that are Read later by themselves or have their own filter, so those posts can sit in Read later under no menu item.

  Likely: “move posts about X to Read later” for all feeds or a category is one of the first filters a user would write, and every feed that is Read now by default is then missing from the menu.

- [The popup rescans every unread post on each pause in typing](#the-popup-rescans-every-unread-post-on-each-pause-in-typing): the count of posts that would change goes through all unread posts of the scope, and for a filter for all feeds that is every unread post, about 300 ms after each change of the query or action.

  Possible: harmless for a feed; for a global filter it depends on the unread backlog, and users with thousands of unread posts are normal for this app, so typing in that popup can lag on a phone. Not measured.

- [Changing a feed’s reading no longer touches read posts](#changing-a-feed-s-reading-no-longer-touches-read-posts): the one recalculation now covers unread posts only, so after switching a feed between Read now and Read later, its read posts keep the old reading.

  Possible: read posts are shown in history and stay in the database for a while; anything that groups read posts by reading will show them in the old place.

- [Every filter is parsed again for every post](#every-filter-is-parsed-again-for-every-post): the query text is turned into a tree each time a post is checked, so a refresh of many feeds with many filters repeats the same parsing thousands of times.

  Unlikely: queries are short and parsing is cheap; it shows up only with dozens of global filters and a long first sync.

---

## The menu ignores filters of categories, accounts and all feeds

`laterMenu` asks only for the feed’s own filters.

@diff core/menu.ts:11-15

## The popup rescans every unread post on each pause in typing

`previewRecalc` runs `applyFilters` for each unread post of the scope, and the popup calls it from an effect.

@diff web/popups/filter.svelte:24-29

@diff core/post.ts:38-41

## Changing a feed’s reading no longer touches read posts

The `post.read` guard is there to keep `delete` filters away from read posts, and it also skips the move.

@diff core/post.ts:24-26

## Every filter is parsed again for every post

@diff core/filter.ts:35-38
