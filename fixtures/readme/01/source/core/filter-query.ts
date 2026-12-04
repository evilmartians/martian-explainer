import type { Post } from './post.ts'

export type Query =
  | { type: 'and' | 'or'; left: Query; right: Query }
  | { type: 'not'; query: Query }
  | { type: 'term'; name: string; value: string }
  | { type: 'text'; pattern: RegExp }

export class QueryError extends Error {
  constructor(
    message: string,
    public position: number
  ) {
    super(message)
  }
}

const TERMS: Record<string, (post: Post, value: string) => boolean | undefined> = {
  has: (post, value) => (value === 'link' ? links(post).length > 0 : post.media.some(i => i.type === value)),
  is: (post, value) => (value === 'repost' ? post.repost : undefined),
  lang: (post, value) => (post.lang ? post.lang === value : undefined),
  link: (post, value) => links(post).some(url => url.includes(value)),
  title: (post, value) => textPattern(value).test(post.title ?? '')
}

/** Text in quotes matches whole words; a star matches a part of a word. */
function textPattern(text: string): RegExp {
  let source = text
    .split('*')
    .map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('[\\p{L}\\p{N}]*')
  return new RegExp(`(?<![\\p{L}\\p{N}])${source}(?![\\p{L}\\p{N}])`, 'iu')
}

function links(post: Post): string[] {
  return [post.url, ...post.text.matchAll(/https?:\/\/\S+/g)].map(String)
}

export function parseQuery(input: string): Query {
  let tokens = tokenize(input)
  let query = parseOr(tokens)
  if (tokens.length > 0) {
    throw new QueryError(`Unexpected ${tokens[0]!.value}`, tokens[0]!.position)
  }
  return query
}

/**
 * `undefined` means the post has no data to answer the query, like `lang:en`
 * for a post without a language. Callers decide what to do with it.
 */
export function matchQuery(query: Query, post: Post): boolean | undefined {
  switch (query.type) {
    case 'and': {
      let left = matchQuery(query.left, post)
      return left === false ? false : and(left, matchQuery(query.right, post))
    }
    case 'or': {
      let left = matchQuery(query.left, post)
      return left === true ? true : or(left, matchQuery(query.right, post))
    }
    case 'not': {
      let inner = matchQuery(query.query, post)
      return inner === undefined ? undefined : !inner
    }
    case 'term':
      return TERMS[query.name]!(post, query.value)
    case 'text':
      return query.pattern.test(`${post.title ?? ''}\n${post.text}`)
  }
}
