import { number, object, oneOf, optional, string } from './validate.ts'

export const feedSchema = object({
  id: string(),
  categoryId: optional(string()),
  reading: oneOf(['now', 'later']),
  title: string(),
  url: string()
})

export const postSchema = object({
  id: string(),
  feedId: string(),
  reading: oneOf(['now', 'later']),
  text: string(),
  title: optional(string()),
  url: optional(string())
})

export const filterSchema = object({
  id: string(),
  action: oneOf(['delete', 'now', 'later']),
  categoryId: optional(string()),
  feedId: optional(string()),
  priority: number(),
  query: string()
})
