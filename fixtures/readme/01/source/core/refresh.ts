import { getFeeds, loadPosts } from './feed.ts'
import { applyFilters } from './filter.ts'
import { store } from './store.ts'

export async function refreshPosts(): Promise<void> {
  for (let feed of getFeeds()) {
    let posts = await loadPosts(feed)
    for (let post of posts) {
      if (store.posts.has(post.id)) continue
      let action = applyFilters(post) ?? feed.reading
      if (action === 'delete') continue
      store.posts.set(post.id, { ...post, reading: action })
    }
    feed.refreshedAt = Date.now()
  }
}
