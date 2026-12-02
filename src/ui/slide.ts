import { createEffect, createSignal, on } from "solid-js";

/**
 * Something that opens and shuts (a file's code, a comment card's thread) slides open or shut when a click
 * does it: its height runs from where it is to where it goes, 200ms (or by `duration`), ease-out. Anything else (a key, a
 * thread brought on screen from a list, reduced motion) changes it at once. The body stays mounted until
 * it has slid shut; a click in the middle of a slide turns it round from where it is.
 */

/** The slides running, each with the body it moves. */
const running = new Map<() => void, HTMLElement>();

/**
 * Ends every slide (but the one of `except`) at once, at its end: a key or another click acts on the page as it
 * is going to be, not as it is halfway.
 */
export function settleSlides(except?: HTMLElement) {
  for (const [end, el] of [...running]) if (el !== except) end();
}

export type SlideOptions = {
  /** How far a slide runs, out of the body's `height`: all of it unless said otherwise. */
  reach?: (body: HTMLElement, height: number) => number;
  /** Readies a body that has just been mounted to slide open, before it is measured. */
  prepare?: (body: HTMLElement) => void;
  /** A close that happens at once even after a click. */
  shutAtOnce?: (body: HTMLElement) => boolean;
  /** How long a slide over `distance` px takes, in ms. */
  duration?: (distance: number) => number;
  /**
   * The body fades with its slide, in the same timing family: out over the first 60% of a close, so what is left
   * of it at the end is no longer its content; in over the whole of an open, starting with it.
   */
  fade?: boolean;
  /**
   * Other parts that change with the body, moved in its timing (a card's head taking its short form): starts their
   * animations and returns them. Called before the ones of the slide it turns round are taken off, so it can start
   * from where they are; they are ended with the slide, after its `done`.
   */
  alongside?: (way: "opening" | "shutting", timing: KeyframeAnimationOptions) => Animation[];
};

const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

export function createSlide(open: () => boolean, options: SlideOptions = {}) {
  const reach = options.reach ?? ((_: HTMLElement, height: number) => height);
  const [mounted, setMounted] = createSignal(open());
  let body: HTMLElement | undefined;
  let current: Animation | undefined;
  let clicked = false;
  let openOnMount = false;

  let fading: Animation | undefined;
  let extras: Animation[] = [];
  const stopExtras = () => {
    for (const a of extras) a.cancel();
    extras = [];
  };
  // `sliding`, and which way: `opening` or `shutting`.
  const mark = (el: HTMLElement, way?: "opening" | "shutting") => {
    el.classList.toggle("sliding", !!way);
    el.classList.toggle("opening", way === "opening");
    el.classList.toggle("shutting", way === "shutting");
  };
  const run = (from: number, to: number, done?: () => void) => {
    const el = body!;
    const way = to > from ? "opening" : "shutting";
    mark(el, way);
    const duration = options.duration?.(Math.abs(to - from)) ?? 200;
    const anim = el.animate({ height: [`${from}px`, `${to}px`] }, { duration, easing: EASE_OUT });
    const next = options.alongside?.(way, { duration, easing: EASE_OUT, fill: "forwards" }) ?? [];
    stopExtras();
    extras = next;
    fading?.cancel();
    fading = !options.fade
      ? undefined
      : to > from
        ? el.animate({ opacity: [0, 1] }, { duration, easing: EASE_OUT })
        : el.animate({ opacity: [1, 0] }, { duration: duration * 0.6, easing: EASE_OUT, fill: "forwards" });
    current = anim;
    const end = () => {
      running.delete(end);
      if (current !== anim) return;
      current = undefined;
      anim.cancel();
      fading?.cancel();
      fading = undefined;
      mark(el);
      done?.();
      stopExtras();
    };
    running.set(end, el);
    anim.onfinish = end;
  };

  createEffect(
    on(
      open,
      (isOpen) => {
        const animate = clicked && !matchMedia("(prefers-reduced-motion: reduce)").matches;
        clicked = false;
        // Where a slide that is being turned round had got to.
        const at = current && body ? body.getBoundingClientRect().height : undefined;
        const turned = current;
        current = undefined;
        turned?.cancel();
        fading?.cancel();
        fading = undefined;
        if (body) mark(body);
        if (isOpen) {
          if (!mounted()) {
            openOnMount = animate;
            if (!animate) stopExtras();
            setMounted(true);
          } else if (animate && body && at !== undefined) {
            run(at, reach(body, body.scrollHeight));
          } else stopExtras();
          return;
        }
        const from = body ? (at ?? reach(body, body.getBoundingClientRect().height)) : 0;
        if (!animate || !body || from <= 0 || options.shutAtOnce?.(body)) {
          setMounted(false);
          stopExtras();
          return;
        }
        run(from, 0, () => setMounted(false));
      },
      { defer: true },
    ),
  );
  // A body mounted by a click slides open from nothing.
  createEffect(() => {
    if (!mounted() || !openOnMount || !body) return;
    openOnMount = false;
    options.prepare?.(body);
    const to = reach(body, body.scrollHeight);
    if (to > 0) run(0, to);
  });

  return {
    mounted,
    ref: (el: HTMLElement) => (body = el),
    /** Call before the click's change: the slide is for it, and the other slides end first. */
    byClick: () => {
      settleSlides(body);
      clicked = true;
    },
  };
}
