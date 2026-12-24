// Where the server has a review: its pages, and what they ask it for. The UI uses this too.

/** The pages of a review: `/reviews/<name>/code`. */
export const pagesUrl = (review: string) => `/reviews/${encodeURIComponent(review)}`;

/** The routes of a review: `/api/reviews/<name>/threads`. */
export const apiUrl = (review: string) => `/api/reviews/${encodeURIComponent(review)}`;

/** The screenshots and recordings of a round. */
export const mediaUrl = (review: string, round: string) => `${apiUrl(review)}/media/${round}/`;

/** The review an address is of, and the rest of the address: `/reviews/x/code` -> `x`, `/code`. Null for any other. */
export function splitReviewUrl(prefix: "/reviews/" | "/api/reviews/", pathname: string): { review: string; rest: string } | null {
  if (!pathname.startsWith(prefix)) return null;
  const [name, ...rest] = pathname.slice(prefix.length).split("/");
  try {
    return name ? { review: decodeURIComponent(name), rest: `/${rest.join("/")}` } : null;
  } catch {
    return null; // not an address of ours: a `%` that encodes nothing
  }
}
