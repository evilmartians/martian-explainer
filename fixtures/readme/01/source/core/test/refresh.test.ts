import { deepEqual } from 'node:assert/strict'
import { test } from 'node:test'

import { addFilter } from '../filter.ts'
import { refreshPosts } from '../refresh.ts'
import { store } from '../store.ts'
import { testFeed } from './utils.ts'

test('applies feed filters to new posts', async () => {
  let feed = testFeed({ posts: [{ text: 'Buy now #ad' }, { text: 'Release notes' }] })
  addFilter({ feedId: feed.id }, { action: 'delete', query: '"#ad"' })
  await refreshPosts()
  deepEqual(texts(), ['Release notes'])
})

test('applies filters for all feeds to new posts', async () => {
  testFeed({ posts: [{ text: 'Buy now #ad' }] })
  testFeed({ posts: [{ text: 'Also #ad' }, { text: 'Changelog' }] })
  addFilter({}, { action: 'delete', query: '"#ad"' })
  await refreshPosts()
  deepEqual(texts(), ['Changelog'])
})

function texts(): string[] {
  return [...store.posts.values()].map(post => post.text)
}
