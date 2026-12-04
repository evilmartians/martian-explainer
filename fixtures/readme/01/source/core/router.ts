export const routes = {
  accounts: '/settings/accounts',
  categories: '/settings/categories',
  feed: '/feeds/:id',
  filters: '/settings/filters',
  home: '/',
  later: '/later',
  posts: '/settings/posts'
} as const

export type Route = keyof typeof routes
