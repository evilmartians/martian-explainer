import { parseQuery, matchQuery } from './filter-query.ts'
import { getFeed } from './feed.ts'
import type { Post } from './post.ts'
import { store } from './store.ts'

export type FilterAction = 'delete' | 'now' | 'later'

export interface Filter {
  id: string
  action: FilterAction
  categoryId?: string
  feedId?: string
  priority: number
  query: string
}

export type FilterScope = { feedId: string } | { categoryId: string } | { accountId: string } | {}

export function getFilters(scope: FilterScope): Filter[] {
  return store.filters.filter(filter => sameScope(filter, scope)).sort((a, b) => a.priority - b.priority)
}

/** Filters of the feed first, then of its category, its account, and all feeds. */
export function filtersForPost(post: Post): Filter[] {
  let feed = getFeed(post.feedId)
  return [
    ...getFilters({ feedId: feed.id }),
    ...(feed.categoryId ? getFilters({ categoryId: feed.categoryId }) : []),
    ...(feed.accountId ? getFilters({ accountId: feed.accountId }) : []),
    ...getFilters({})
  ]
}

export function applyFilters(post: Post): FilterAction | undefined {
  for (let filter of filtersForPost(post)) {
    // A post which cannot answer the query is kept: deleting is not undoable.
    if (matchQuery(parseQuery(filter.query), post) === true) return filter.action
  }
  return undefined
}

export function addFilter(scope: FilterScope, fields: Pick<Filter, 'action' | 'query'>): Filter {
  let filter = { id: crypto.randomUUID(), priority: getFilters(scope).length, ...scope, ...fields }
  store.filters.push(filter)
  recalcPosts(scope)
  return filter
}
