// The review this page is of: the server has several, each under an address of its own.

import { useLocation } from "@solidjs/router";
import { apiUrl, pagesUrl, splitReviewUrl } from "../core/urls.ts";

const review = splitReviewUrl("/reviews/", location.pathname)?.review ?? "";

/** What the addresses of the pages start with; the router puts it before every link. */
export const BASE = pagesUrl(review);

/** The address of one of the review's routes: `endpoint("threads")`. */
export const endpoint = (route: string) => `${apiUrl(review)}/${route}`;

/** The path of the current page as the routes and the links have it, without `BASE`. */
export function usePath(): () => string {
  const location = useLocation();
  return () => location.pathname.slice(BASE.length) || "/";
}
