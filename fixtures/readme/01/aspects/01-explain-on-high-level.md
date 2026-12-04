# Explain on high level

Filters used to belong to one feed. Now a filter can also cover a category, an account, or all feeds, and it is written in a small query language: text in quotes and terms like `is:repost` or `link:youtube.com`, combined by `and`, `or`, `not`. The old substring matching is gone.

Saved posts are filtered again whenever a filter, a feed's reading, or a feed's category changes, so a new `delete` filter also removes unread posts that are already in the app. The filter popup shows how many posts that will be before saving.

---

Start with the language. `parseQuery` turns the text into a tree and `matchQuery` answers it for a post with `true`, `false`, or `undefined` when the post has no data for the question.

@diff core/filter-query.ts:47-71

A filter now carries an optional `categoryId` or `feedId`; a filter with neither is for an account or for all feeds. `filtersForPost` collects the filters which apply to a post, the narrowest scope first, and `applyFilters` takes the action of the first one that matches.

@diff core/filter.ts:23-40

New posts go through `applyFilters` on refresh, and saved posts go through it in `recalcPosts`.

@diff core/post.ts:18-36
