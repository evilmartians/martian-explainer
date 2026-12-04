import { getFeeds } from './feed.ts'
import { getFilters } from './filter.ts'

export interface MenuItem {
  feedId: string
  title: string
  unread: number
}

/** Feeds listed in the Read later menu: later by themselves or by their own filter. */
export function laterMenu(): MenuItem[] {
  return getFeeds()
    .filter(feed => feed.reading === 'later' || getFilters({ feedId: feed.id }).some(i => i.action === 'later'))
    .map(feed => ({ feedId: feed.id, title: feed.title, unread: feed.unreadLater }))
}
