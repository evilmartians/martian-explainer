import { getFeed } from './feed.ts'
import { applyFilters, type FilterScope } from './filter.ts'
import { store } from './store.ts'

export interface Post {
  id: string
  feedId: string
  lang?: string
  media: { type: 'photo' | 'video'; url: string }[]
  read: boolean
  reading: 'now' | 'later'
  repost: boolean
  text: string
  title?: string
  url?: string
}

/**
 * Applies the filters again to saved posts. Called after every change of
 * a feed's reading, a move of a feed to another category, and a filter edit.
 */
export function recalcPosts(scope: FilterScope): number {
  let changed = 0
  for (let post of postsIn(scope)) {
    if (post.read) continue
    let action = applyFilters(post) ?? getFeed(post.feedId).reading
    if (action === 'delete') {
      store.posts.delete(post.id)
      changed += 1
    } else if (post.reading !== action) {
      post.reading = action
      changed += 1
    }
  }
  return changed
}

/** How many unread posts `recalcPosts` would change, for the filter popup. */
export function previewRecalc(scope: FilterScope): number {
  return postsIn(scope).filter(post => !post.read && (applyFilters(post) ?? post.reading) !== post.reading).length
}
