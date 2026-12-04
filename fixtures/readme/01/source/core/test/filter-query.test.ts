import { equal, throws } from 'node:assert/strict'
import { test } from 'node:test'

import { matchQuery, parseQuery, QueryError } from '../filter-query.ts'
import { testPost } from './utils.ts'

function check(query: string, post: Parameters<typeof testPost>[0]): boolean | undefined {
  return matchQuery(parseQuery(query), testPost(post))
}

test('matches whole words', () => {
  equal(check('"ad"', { text: 'An ad for shoes' }), true)
  equal(check('"ad"', { text: 'Read this' }), false)
  equal(check('"ad*"', { text: 'New adverts' }), true)
})

test('combines terms', () => {
  equal(check('"erid" or "#ad"', { text: 'Buy now #ad' }), true)
  equal(check('is:repost and not has:photo', { repost: true }), true)
  equal(check('title:"sponsored"', { title: 'Sponsored: shoes' }), true)
})

test('does not answer without data', () => {
  equal(check('lang:en', { text: 'Hello' }), undefined)
  equal(check('not lang:en', { text: 'Hello' }), undefined)
  equal(check('lang:en or "hello"', { text: 'Hello' }), true)
})

test('reports the position of an error', () => {
  throws(() => parseQuery('"ad" or'), new QueryError('Unexpected end of query', 7))
})
