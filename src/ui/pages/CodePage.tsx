import { For, Show, createEffect, createMemo, createSignal, on, onCleanup, onMount, untrack } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { A, useLocation, useNavigate, useParams, useSearchParams } from "@solidjs/router";
import { useReview } from "../review.tsx";
import { useComments } from "../comments.tsx";
import { useViewed } from "../viewed.tsx";
import { slicePath, useSlices } from "../slices.tsx";
import { createCodeNav } from "../codeNav.ts";
import { Diff, NO_FULL_FILE, fileAnchor, settleChunksIn, type DiffMode } from "../components/Diff.tsx";
import { settleSlides } from "../slide.ts";
import { FileTree, buildTree, treeFiles } from "../components/FileTree.tsx";
import { useSelectionPopover } from "../components/TextComments.tsx";
import { openFinishDialog } from "../components/FinishDialog.tsx";
import { focusRequest, focusWaitsWhile, useThreadFocus } from "../threadFocus.ts";
import type { Anchor, DiffFile, LineAnchor } from "../../core/types.ts";
import { anchorFile, anchorViews, inView, placesOf } from "../../core/anchor.ts";
import { changeCount } from "../../core/diff.ts";
import { OTHER_ID } from "../../core/slice.ts";
import { ArrowDownIcon, ArrowUpIcon, SidebarIcon, SplitIcon, UnifiedIcon, XmarkIcon } from "../icons.tsx";

/**
 * The whole diff of the round, GitHub-like, with a collapsible file tree on
 * the left, files marked as viewed, and keyboard navigation (see SHORTCUTS).
 * `?mode=split` switches the view; in an incremental round `?diff=full` shows
 * the whole change instead of the changes since the previous round. Each file
 * can be switched to every line of it, from its header.
 *
 * Under `/slices/<id>/code` it is the Code page of a slice: the same page over the slice's part of
 * the round's diff. Comments and viewed marks are the round's, so what is read in a slice is read
 * in the whole change too; "Viewed" on a file marks what the slice shows of it.
 */
/** Shows where the keyboard has taken the reader: the nav marks of styles.css, hidden again by a press elsewhere. */
const showNavMarks = () => document.documentElement.classList.add("nav-marks");

export function CodePage() {
  const review = useReview();
  const comments = useComments();
  const viewed = useViewed();
  const slices = useSlices();
  const route = useParams<{ id?: string }>();
  const inSlice = () => route.id !== undefined;
  type Params = { mode?: string; diff?: string };
  const [params] = useSearchParams<Params>();
  const location = useLocation();
  const navigate = useNavigate();
  // Not the router's own setter: with a `#file-…` in the URL, taking the last parameter away leaves it
  // only the hash to go to, which is the hash of the main page.
  const setParams = (next: Params) =>
    // Where the page is now is not something an effect that calls this follows.
    untrack(() => {
      const query = new URLSearchParams(location.search);
      for (const [name, value] of Object.entries(next)) value === undefined ? query.delete(name) : query.set(name, value);
      const search = query.toString();
      navigate(location.pathname + (search && `?${search}`) + location.hash, { scroll: false, resolve: false });
    });
  const mode = (): DiffMode => (params.mode === "split" ? "split" : "unified");
  const setMode = (m: DiffMode) => setParams({ mode: m === "unified" ? undefined : m });
  /** The files shown whole, by path, instead of the hunks and the lines around them. */
  const [wholeFiles, setWholeFiles] = createStore<Record<string, boolean>>({});
  // A slice is cut from the round's own diff: there is no whole change of it to switch to.
  const incremental = () => review()?.round.kind === "incremental" && !inSlice();
  /** What the toolbar's "Since round N | Whole change" asks for; the files follow once they have arrived. */
  const wantWhole = () => incremental() && params.diff === "full";
  // The whole change is fetched when asked for. Until it has arrived the files on screen stay,
  // and then both swap at once: no empty list in between.
  const shown = createMemo<{ whole: boolean; diff: DiffFile[] }>((prev) => {
    const want = wantWhole();
    const diff = inSlice() ? review() && slices() && (slices.item(route.id!)?.diff ?? []) : want ? review()?.fullDiff : review()?.diff;
    // The same files as before are the same value: a slice's list is fetched again whenever another slice is written.
    if (diff && prev && prev.diff === diff && prev.whole === want) return prev;
    return diff ? { whole: want, diff } : (prev ?? { whole: false, diff: [] });
  });
  /** A slice that has no part of the diff, once that is known: not one whose part is still being named. */
  const noPart = () => {
    if (!inSlice() || !review() || !slices() || shown().diff.length > 0) return false;
    const writing = route.id === OTHER_ID ? slices.pages().some((p) => p.proposed && p.status === "writing") : slices.item(route.id!)?.page?.status === "writing";
    return !writing;
  };
  const whole = () => shown().whole;

  // Files in the tree's order, so that reading top to bottom follows the tree.
  const allFiles = createMemo(() => treeFiles(buildTree(shown().diff)));
  const [query, setQuery] = createSignal("");
  const [hideViewed, setHideViewed] = createSignal(false);
  const files = createMemo(() => {
    const q = query().trim().toLowerCase();
    return allFiles().filter((f) => (!q || f.path.toLowerCase().includes(q)) && !(hideViewed() && viewed.isViewed(f)));
  });
  const tree = createMemo(() => buildTree(files()));
  // For the "change N of M" of the toolbar: a collapsed file does not render its changes.
  const changeCounts = createMemo(() => new Map(files().map((f) => [f.path, changeCount(f)])));
  const viewedCount = () => allFiles().filter(viewed.isViewed).length;
  const totals = () => {
    const list = allFiles();
    return {
      additions: list.reduce((n, f) => n + f.additions, 0),
      deletions: list.reduce((n, f) => n + f.deletions, 0),
    };
  };
  /** The views of the round that have the place of a thread (`anchorViews`). */
  const ownPlaces = createMemo(() => (review()?.diff ?? []).map(placesOf));
  const viewsOf = (a: Anchor) => anchorViews(a, ownPlaces(), incremental() ? review()?.fullFiles : undefined);
  // The threads this view shows. In an incremental round a thread on lines may be of the other view only:
  // on its deleted lines, or on a line this one has in no hunk (unless the file is shown whole).
  const threadCount = (path: string) => {
    const allLines = wholeFiles[path] && shown().diff.find((f) => f.path === path)?.lineCount !== undefined;
    const here = (a: LineAnchor) => !incremental() || viewsOf(a)[whole() ? "whole" : "own"] || (allLines && a.side === "new" && inView(a, whole()));
    return (comments.state()?.threads ?? []).filter((t) => anchorFile(t.anchor) === path && (t.anchor.kind !== "line" || here(t.anchor))).length;
  };

  // Collapsed files: generated and viewed ones by default; toggling sets it explicitly.
  const [openState, setOpenState] = createStore<Record<string, boolean>>({});
  const isOpen = (f: DiffFile) => openState[f.path] ?? !(f.noise || viewed.isViewed(f));
  // Another slice is another list of files (the same page, as the route is the same): what was folded, and the
  // filter, were of the one before. A file there may be a part of a file here.
  createEffect(
    on(
      () => route.id,
      () => {
        setOpenState(reconcile({}));
        setWholeFiles(reconcile({}));
        setCelebrate(false);
        setQuery("");
        setHideViewed(false);
      },
      { defer: true },
    ),
  );
  const setOpen = (f: DiffFile, open: boolean) => {
    setOpenState(f.path, open);
    if (open) nav.opened(f.path);
  };

  const [sidebar, setSidebar] = createSignal(stored("mex.sidebar") !== "closed");
  const [width, setWidth] = createSignal(Number(stored("mex.sidebarWidth")) || 300);
  createEffect(() => store("mex.sidebar", sidebar() ? "open" : "closed"));
  createEffect(() => store("mex.sidebarWidth", String(width())));

  let root!: HTMLDivElement;
  let main!: HTMLDivElement;
  let aside!: HTMLElement;
  let toolbar!: HTMLDivElement;

  /**
   * The toolbar wraps (and stops sticking) only when its items do not fit on one
   * line. Measured, not a breakpoint: the room depends on the file tree's width,
   * and on whether it is shown. No item stretches, so the width they need is the
   * same wrapped or not, and the check does not flip back and forth.
   */
  const [toolbarWraps, setToolbarWraps] = createSignal(false);
  // Short of room, the change counter drops its word ("1 of 3") before the toolbar wraps.
  const [compact, setCompact] = createSignal(false);
  let wordWidth = 0;
  const fitToolbar = () => {
    const items = [...toolbar.children] as HTMLElement[];
    const style = getComputedStyle(toolbar);
    const gap = parseFloat(style.columnGap) || 0;
    const word = toolbar.querySelector<HTMLElement>(".change-word");
    if (word && word.offsetWidth > 0) wordWidth = word.getBoundingClientRect().width;
    // What the items need with the counter's word, shown or not.
    const need = items.reduce((w, el) => w + el.getBoundingClientRect().width, 0) + gap * (items.length - 1) + (compact() ? wordWidth : 0);
    // The room inside the toolbar's padding: with the tree hidden, the padding keeps the toggle's place free.
    const room = toolbar.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    setCompact(Math.ceil(need) > room);
    setToolbarWraps(Math.ceil(need - wordWidth) > room);
  };
  // Refit when the toolbar resizes, and when an item does without it: the totals and the counter grow with the
  // whole change ("5 files, +38 −10", "of 12"), and would push the last control out past the end.
  const toolbarResized = new ResizeObserver(fitToolbar);
  createEffect(on([() => files(), mode], () => settleChunks()));
  onCleanup(() => toolbarResized.disconnect());

  /**
   * Hides or shows the file tree. From the button, the tree's column narrows to
   * nothing and the code widens with it, continuously, the way a window resizes:
   * the code never jumps to its new width (.sidebar-animating in styles.css).
   * From the keyboard (b), pressed all day, it is instant.
   */
  const [animating, setAnimating] = createSignal(false);
  let animationDone: ReturnType<typeof setTimeout> | undefined;
  const toggleSidebar = (animate: boolean) => {
    clearTimeout(animationDone);
    const smooth = animate && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    setAnimating(smooth);
    setSidebar(!sidebar());
    if (smooth) animationDone = setTimeout(() => setAnimating(false), 300);
  };
  onCleanup(() => clearTimeout(animationDone));

  /**
   * A diff chunk the browser has not laid out yet takes a guessed height (Chunks in Diff.tsx),
   * and new chunks on screen are only laid out a frame after they appear: the page would show
   * guessed heights for one frame and then jump (switching to the whole change, to split view).
   * So, before the first paint, the new chunks on and near the screen are laid out at once.
   */
  const settleChunks = () => {
    // Wider than the screen: the browser itself lays out chunks a margin beyond it in the next frame.
    if (root) settleChunksIn(root, -window.innerHeight, window.innerHeight * 3);
  };

  /**
   * The tree fills the window below its top, so its footer is always in sight:
   * above it, banners that scroll away (the round note) push it down until they
   * have scrolled off; its fixed height in CSS would leave its bottom off screen.
   */
  let sidebarH = 0;
  const fitSidebar = () => {
    if (!aside) return;
    const h = Math.round(window.innerHeight - Math.max(0, aside.getBoundingClientRect().top));
    if (h === sidebarH) return;
    sidebarH = h;
    aside.style.setProperty("--sidebar-h", `${h}px`);
  };
  onMount(() => {
    window.addEventListener("scroll", fitSidebar, { passive: true });
    window.addEventListener("resize", fitSidebar);
    onCleanup(() => {
      window.removeEventListener("scroll", fitSidebar);
      window.removeEventListener("resize", fitSidebar);
    });
  });
  let filter!: HTMLInputElement;
  // Text selected inside a line thread can be quoted in a reply to it.
  const selection = useSelectionPopover(() => main);
  const nav = createCodeNav(() => root);
  const [current, setCurrent] = createSignal<string>();
  const [position, setPosition] = createSignal({ index: 0, total: 0 });
  const [help, setHelp] = createSignal(false);
  const [toast, setToast] = createSignal<string>();
  const [celebrate, setCelebrate] = createSignal(false);
  // The files of the round that are not viewed yet, whatever part of it is on screen. In a slice the last
  // "Viewed" ends the slice, and the review only when nothing of the change is left.
  const unviewed = () => (inSlice() ? (review()?.diff ?? []).filter((f) => !viewed.isViewed(f)).length : allFiles().length - viewedCount());
  /** From a slice that is viewed: the next one with something left to read, the ribbon's order going round. */
  const nextSlice = () => {
    const list = slices.items();
    const at = list.findIndex((i) => i.id === route.id);
    return [...list.slice(at + 1), ...list.slice(0, Math.max(at, 0))].find((i) => i.diff.some((f) => !viewed.isViewed(f)));
  };

  // Scroll spy: the file the reader is in, and how many changes are behind them.
  let frame = 0;
  const track = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      setCurrent(nav.currentFile());
      setPosition(nav.position(changesIn));
    });
  };
  onMount(() => {
    window.addEventListener("scroll", track, { passive: true });
    window.addEventListener("resize", track);
    onCleanup(() => {
      window.removeEventListener("scroll", track);
      window.removeEventListener("resize", track);
    });
  });
  // The page changes without scrolling too: a file loads its lines, a thread comes in.
  const resized = new ResizeObserver(track);
  onCleanup(() => resized.disconnect());
  // Anything that changes the rows changes the positions.
  createEffect(on([files, mode, viewedCount, () => ({ ...openState }), () => ({ ...wholeFiles }), () => review()], track));

  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  const say = (text: string) => {
    clearTimeout(toastTimer);
    setToast(text);
    toastTimer = setTimeout(() => setToast(undefined), 1800);
  };

  const fileByPath = (path: string | undefined) => files().find((f) => f.path === path);
  const after = (file: DiffFile) => files().slice(files().indexOf(file) + 1);

  /** Marks files as viewed (collapsing them) or not (opening them). */
  const markViewed = (list: DiffFile[], value: boolean) => {
    const wasAll = viewedCount() === allFiles().length;
    // A file a slice shows a part of: only that part is marked.
    const whole = (f: DiffFile) => review()?.diff.find((x) => x.key === f.key);
    const parts = inSlice() ? list.filter((f) => f.hunks.length > 0 && whole(f) && whole(f) !== f) : [];
    const rest = list.filter((f) => !parts.includes(f));
    if (rest.length > 0) void viewed.set(rest, value);
    for (const part of parts) void viewed.setPart(whole(part)!, part, value);
    for (const f of list) setOpen(f, !value);
    if (value && !wasAll && viewedCount() === allFiles().length) setCelebrate(true);
  };

  /**
   * Viewed from the file's own header or the `v` key: the reader is in that
   * file, so after it collapses they continue with the next one.
   */
  const toggleViewed = (file: DiffFile) => {
    const value = !viewed.isViewed(file);
    const next = after(file)[0];
    markViewed([file], value);
    nav.showFile(value && next ? next.path : file.path);
    track();
  };

  /**
   * Opens or closes a file by a click on its header. Closing the file the
   * reader is in leaves them at that file; with another one, they stay where
   * they are.
   */
  const toggleOpen = (file: DiffFile) => {
    const inside = nav.inFile(file.path);
    nav.stay(() => setOpen(file, !isOpen(file)));
    if (inside && !isOpen(file)) nav.closedFile(file.path);
    track();
  };

  /**
   * Viewed from the file tree, for a file or a directory of them. The reader
   * is not taken anywhere; when the file they are in collapses, they are at
   * that file.
   */
  const markViewedInTree = (list: DiffFile[], value: boolean) => {
    const inside = value ? list.find((f) => nav.inFile(f.path)) : undefined;
    nav.stay(() => markViewed(list, value));
    if (inside) nav.showFile(inside.path);
    track();
  };

  const select = (file: DiffFile) => {
    setOpen(file, true);
    nav.showFile(file.path);
    history.replaceState(history.state, "", `#${fileAnchor(file.path)}`);
    track();
  };

  const nextUnviewed = () => {
    const from = fileByPath(nav.currentFile());
    const list = files();
    const start = from ? list.indexOf(from) + 1 : 0;
    const next = [...list.slice(start), ...list.slice(0, start)].find((f) => !viewed.isViewed(f));
    if (next) select(next);
    else say("All files are viewed");
  };

  /** Selects the lines of the current change, from its first `+` to its last (a shift+click), and opens the composer. */
  const commentOnChange = () => {
    if (nav.focusedRows().length === 0) nav.focusChange(nav.currentChange() ?? null);
    const rows = nav.focusedRows();
    const buttons = rows.flatMap((r) => [...r.querySelectorAll<HTMLButtonElement>(".add-comment")]);
    if (buttons.length === 0) return say(rows.length ? "This round takes no more comments" : "No change here to comment on");
    buttons[0].click();
    if (buttons.length > 1) buttons.at(-1)!.dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey: true }));
  };

  const toggleMode = () => {
    const path = nav.currentFile();
    setMode(mode() === "unified" ? "split" : "unified");
    if (path) requestAnimationFrame(() => nav.showFile(path));
  };

  /** The button in the header of the file the reader is in (Diff.tsx), which is there when the file has more lines to show. */
  const toggleWholeFile = () => {
    const path = nav.currentFile();
    const section = path && document.getElementById(fileAnchor(path));
    if (!section) return;
    const button = section.querySelector<HTMLButtonElement>("button.whole-file");
    if (!button) say("This file has no more lines to show");
    else if (button.disabled) say(NO_FULL_FILE);
    else button.click();
  };

  // j, k, ] and [ go through everything in the diff: a collapsed file that
  // holds what the key steps through is a stop on the way, opened with x.
  const changesIn = (path: string) => changeCounts().get(path) ?? 0;
  /** A step made with a key: the toolbar follows it even when the page did not scroll; at the end, `end` says so. */
  const stepped = (moved: boolean, end: string) => {
    track();
    if (!moved) say(end);
  };

  const keys: Record<string, () => void> = {
    j: () => stepped(nav.change(1, changesIn), "Last change. u jumps to the next unviewed file"),
    k: () => stepped(nav.change(-1, changesIn), "First change"),
    n: () => stepped(nav.file(1), "Last file"),
    p: () => stepped(nav.file(-1), "First file"),
    J: () => keys.n(),
    K: () => keys.p(),
    "]": () => stepped(nav.thread(1, threadCount), "No more comments below"),
    "[": () => stepped(nav.thread(-1, threadCount), "No more comments above"),
    u: nextUnviewed,
    v: () => {
      const file = fileByPath(nav.currentFile());
      if (file) toggleViewed(file);
    },
    x: () => {
      const file = fileByPath(nav.currentFile());
      if (!file) return;
      setOpen(file, !isOpen(file));
      nav.showFile(file.path);
      track();
    },
    c: commentOnChange,
    s: toggleMode,
    f: toggleWholeFile,
    b: () => toggleSidebar(false),
    "/": () => {
      setSidebar(true);
      filter.focus();
      filter.select();
    },
    t: () => keys["/"](),
    "?": () => setHelp(!help()),
  };

  onMount(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        if (help() || celebrate()) {
          setHelp(false);
          setCelebrate(false);
        } else nav.clearFocus();
        return;
      }
      const target = e.target as HTMLElement;
      // Keys typed into a field are text. A checkbox takes none of these keys: after ticking "Viewed" they go on working.
      const field = target.closest<HTMLElement>("input, textarea, select, [contenteditable]");
      if (field && !(field instanceof HTMLInputElement && field.type === "checkbox")) return;
      const action = keys[e.key];
      if (!action || celebrate() || (help() && e.key !== "?")) return;
      e.preventDefault();
      settleSlides();
      showNavMarks();
      action();
    };
    window.addEventListener("keydown", onKey);
    // A press anywhere is not a move of the keyboard's: its marks go, until the next move (a toolbar arrow puts them back on its click).
    const onPointer = () => document.documentElement.classList.remove("nav-marks");
    window.addEventListener("pointerdown", onPointer, true);
    onCleanup(() => {
      window.removeEventListener("pointerdown", onPointer, true);
      document.documentElement.classList.remove("nav-marks");
    });
    onCleanup(() => window.removeEventListener("keydown", onKey));
  });

  // A `#file-…` link (from an aspect's snippet, or a reload) opens that file.
  /** The hash the files were first looked through for: the page goes to the whole change for it only then, so the reader can leave that view with the hash still there. */
  let hashSeen: string | undefined;
  createEffect(
    on(allFiles, (list) => {
      const hash = decodeURIComponent(window.location.hash.slice(1));
      const file = hash && list.find((f) => fileAnchor(f.path) === hash);
      if (file) {
        hashSeen = hash;
        return void requestAnimationFrame(() => select(file));
      }
      if (!hash || !review() || hash === hashSeen) return;
      hashSeen = hash;
      // A file only the whole change has (a thread left there): this runs again once its files are here.
      if (incremental() && !wantWhole() && review()!.fullFiles?.some((f) => fileAnchor(f.path) === hash)) setParams({ diff: "full" });
    }),
  );

  // A `#thread-N` link (to a thread of an earlier round, see ThreadRefBlock) brings that thread on screen, once.
  const focus = useThreadFocus();
  let threadSeen: string | undefined;
  createEffect(() => {
    const id = /^#thread-(\d+)$/.exec(location.hash)?.[1];
    const state = comments.state();
    const key = id && state && `${state.round}/${id}`;
    if (!key || key === threadSeen || !review() || review()!.round.id !== state.round) return;
    threadSeen = key;
    const thread = state.threads.find((t) => t.id === Number(id));
    if (thread) untrack(() => focus(thread));
  });

  // A thread being focused (threadFocus.ts) must be on the page: in a view that shows it, with its
  // file open and not filtered out. The scrolling is done there once it renders. The view stays when it
  // has the thread's place (`anchorViews`); otherwise it is the whole change when that one has it (a file
  // or a line the follow-up did not touch, a deleted line commented on there), or the round's own diff.
  // The whole change is fetched when first asked for, which may take longer than a thread is waited for.
  onCleanup(focusWaitsWhile(() => wantWhole() !== whole()));
  createEffect(() => {
    const thread = focusRequest();
    const path = thread && anchorFile(thread.anchor);
    if (!path) return;
    const views = viewsOf(thread.anchor);
    if (incremental() && !views[wantWhole() ? "whole" : "own"] && (views.whole || views.own)) return void setParams({ diff: views.whole ? "full" : undefined });
    const file = allFiles().find((f) => f.path === path);
    if (!file) return;
    untrack(() => {
      if (!files().includes(file)) {
        setQuery("");
        setHideViewed(false);
      }
      setOpen(file, true);
    });
  });

  const startResize = (e: PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width();
    const move = (m: PointerEvent) => setWidth(Math.min(640, Math.max(200, w0 + m.clientX - x0)));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("resizing");
    };
    document.body.classList.add("resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <Show when={viewed.loaded() && review()} fallback={<p class="muted">Loading…</p>}>
      {(r) => (
        <div
          ref={(el) => {
            root = el;
            resized.observe(el);
          }}
          class="code-layout" classList={{ "sidebar-closed": !sidebar(), "sidebar-animating": animating(), "toolbar-wraps": toolbarWraps() }} style={{ "--sidebar-w": `${width()}px` }}>
          <aside
            class="file-sidebar"
            aria-label="Changed files"
            ref={(el) => {
              aside = el;
              requestAnimationFrame(fitSidebar);
            }}
          >
            {/* Outside the panel, so it stays where it is while the panel narrows: beside "Files" when open, beside the toolbar when not. */}
            <button
              class="icon-button sidebar-toggle"
              title={sidebar() ? "Hide the file tree (b)" : "Show the file tree (b)"}
              aria-label={sidebar() ? "Hide the file tree" : "Show the file tree"}
              aria-expanded={sidebar()}
              onClick={() => toggleSidebar(true)}
            >
              <SidebarIcon />
            </button>
            <div class="sidebar-panel">
            <div class="sidebar-content" inert={!sidebar() || undefined}>
            <div class="sidebar-head">
              <div class="sidebar-title">
                <span>Files</span>
                <span class="sidebar-count">
                  {viewedCount()} / {allFiles().length} viewed
                </span>
              </div>
              <div class="progress" title={`${viewedCount()} of ${allFiles().length} files viewed`}>
                <div class="progress-bar" style={{ width: `${(100 * viewedCount()) / Math.max(1, allFiles().length)}%` }} />
              </div>
              <div class="filter-row">
                <input
                  ref={filter}
                  class="file-filter"
                  type="search"
                  placeholder="Filter files  /"
                  value={query()}
                  onInput={(e) => setQuery(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setQuery("");
                      filter.blur();
                    }
                    if (e.key === "Enter" && files()[0]) {
                      select(files()[0]);
                      filter.blur();
                    }
                  }}
                />
                <label class="hide-viewed" title="Hide viewed files">
                  <input type="checkbox" checked={hideViewed()} onChange={(e) => setHideViewed(e.currentTarget.checked)} />
                  unviewed
                </label>
              </div>
            </div>
            <div class="tree-scroll">
              <Show when={files().length > 0} fallback={<p class="muted tree-empty">No files match.</p>}>
                <FileTree
                  nodes={tree()}
                  current={current()}
                  isViewed={viewed.isViewed}
                  setViewed={markViewedInTree}
                  threadCount={threadCount}
                  onSelect={select}
                />
              </Show>
            </div>
            <div class="sidebar-foot muted">
              <button class="link-button" onClick={() => setHelp(true)}>
                Keyboard shortcuts <kbd>?</kbd>
              </button>
            </div>
            </div>
            </div>
            <div class="sidebar-resize" onPointerDown={startResize} title="Drag to resize" />
          </aside>

          <div class="code-main" ref={main}>
            <div
              class="code-toolbar"
              classList={{ compact: compact() }}
              ref={(el) => {
                toolbar = el;
                toolbarResized.observe(el);
                // Its items, once they are in it (the page renders after the review loads).
                requestAnimationFrame(() => {
                  for (const item of el.children) toolbarResized.observe(item);
                });
              }}
            >
              {/* The toggle in the toolbar, right before its first control, when the hidden tree's own toggle would
                  stand apart: a toolbar that wraps (and scrolls away), and a narrow window (styles.css). */}
              <div class="toolbar-lead">
                <button
                  class="icon-button sidebar-toggle toolbar-toggle"
                  title="Show the file tree (b)"
                  aria-label="Show the file tree"
                  aria-expanded={false}
                  onClick={() => toggleSidebar(true)}
                >
                  <SidebarIcon />
                </button>
              <Show when={incremental()}>
                <div class="segmented">
                  <button classList={{ active: !wantWhole() }} onClick={() => setParams({ diff: undefined })}>
                    Since round {Number(r().round.since)}
                  </button>
                  <button classList={{ active: wantWhole() }} onClick={() => setParams({ diff: "full" })}>
                    Whole change
                  </button>
                </div>
              </Show>
              </div>
              <span class="code-totals">
                {allFiles().length} files, <span class="add">+{totals().additions}</span> <span class="del">−{totals().deletions}</span>
              </span>
              <div class="change-nav" title="Changes: j next, k previous">
                <button class="icon-button" onClick={() => (showNavMarks(), keys.k())} title="Previous change (k)" aria-label="Previous change">
                  <ArrowUpIcon />
                </button>
                <span class="change-pos">
                  <span class="change-word">change </span>
                  {/* As wide as the total, so the counter does not shift as the reader moves. */}
                  <span class="change-index" style={{ "min-width": `${String(position().total).length}ch` }}>
                    {position().index || "–"}
                  </span>{" "}
                  of {position().total}
                </span>
                <button class="icon-button" onClick={() => (showNavMarks(), keys.j())} title="Next change (j)" aria-label="Next change">
                  <ArrowDownIcon />
                </button>
              </div>
              <div class="segmented icons" title="s switches">
                <button classList={{ active: mode() === "unified" }} onClick={() => setMode("unified")} aria-label="Unified" title="Unified (s)">
                  <UnifiedIcon />
                </button>
                <button classList={{ active: mode() === "split" }} onClick={() => setMode("split")} aria-label="Split" title="Split (s)">
                  <SplitIcon />
                </button>
              </div>
            </div>
            <Show when={noPart()}>
              <p class="muted code-note">
                This slice has no part of the diff. <A href={review.link(slicePath(route.id!))}>Back to its page</A>
              </p>
            </Show>
            <For each={files()} fallback={<Show when={allFiles().length > 0}><p class="muted code-note">No files match the filter.</p></Show>}>
              {(file) => (
                <Diff
                  file={file}
                  mode={mode()}
                  wholeFile={!!wholeFiles[file.path]}
                  onWholeFile={(on) => nav.keepLines(file.path, () => setWholeFiles(file.path, on))}
                  keepPlace={(change) => nav.keepLines(file.path, change)}
                  wholeChange={whole()}
                  open={isOpen(file)}
                  onToggle={() => toggleOpen(file)}
                  // The file stays open when its last hunk is ticked: it is being read, and collapsing it would move the page.
                  onHunkViewed={() => setOpen(file, true)}
                  actions={
                    <label class="viewed-toggle" classList={{ checked: viewed.isViewed(file) }} title="Mark as viewed (v)">
                      <input type="checkbox" checked={viewed.isViewed(file)} onChange={() => toggleViewed(file)} />
                      Viewed
                    </label>
                  }
                />
              )}
            </For>
            <Show when={files().length > 0}>
              <div class="code-end muted">
                <Show when={viewedCount() < allFiles().length} fallback={<span>Every file is viewed.</span>}>
                  {allFiles().length - viewedCount()} not viewed yet. <button class="link-button" onClick={nextUnviewed}>Go to the next one</button> <kbd>u</kbd>
                </Show>
              </div>
            </Show>
            <selection.Popover />
          </div>

          <Show when={toast()}>
            <div class="toast">{toast()}</div>
          </Show>
          <Show when={help()}>
            <ShortcutHelp onClose={() => setHelp(false)} />
          </Show>
          <Show when={celebrate()}>
            <Celebration
              files={allFiles().length}
              left={unviewed()}
              next={inSlice() ? (nextSlice() ? { title: nextSlice()!.title, href: review.link(slicePath(nextSlice()!.id, true)) } : { title: "the whole change", href: review.link("/code") }) : undefined}
              threads={(comments.state()?.threads ?? []).length}
              canFinish={!comments.state()?.finished}
              onFinish={() => {
                setCelebrate(false);
                openFinishDialog();
              }}
              onClose={() => setCelebrate(false)}
            />
          </Show>
        </div>
      )}
    </Show>
  );
}

const SHORTCUTS: Array<[string[], string]> = [
  [["j", "k"], "next / previous change"],
  [["n", "p"], "next / previous file"],
  [["u"], "next file not viewed yet"],
  [["v"], "mark the file viewed and go on to the next one"],
  [["x"], "collapse / expand the file"],
  [["]", "["], "next / previous comment thread"],
  [["c"], "comment on the lines of the current change"],
  [["/"], "filter files"],
  [["b"], "show / hide the file tree"],
  [["s"], "unified / split view"],
  [["f"], "whole file / changes only"],
  [["Esc"], "clear the highlight, close this"],
];

function ShortcutHelp(props: { onClose: () => void }) {
  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <div class="modal" role="dialog" aria-label="Keyboard shortcuts" onClick={(e) => e.stopPropagation()}>
        <div class="modal-title">
          Keyboard shortcuts
          <button class="icon-button" onClick={props.onClose} title="Close (Esc)" aria-label="Close">
            <XmarkIcon />
          </button>
        </div>
        <table class="shortcuts">
          <tbody>
            <For each={SHORTCUTS}>
              {([combo, what]) => (
                <tr>
                  <td>
                    <For each={combo}>{(k) => <kbd>{k}</kbd>}</For>
                  </td>
                  <td>{what}</td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
        <p class="muted modal-note">The current change is highlighted on the left edge; j from the last change of a file goes into the next file. A collapsed file with changes is a stop on the way: x opens it.</p>
      </div>
    </div>
  );
}

/**
 * Shown once the last file gets marked as viewed. With files of the change left (`left`: the last file of a slice,
 * not of the review) it says the slice is viewed and leads to `next` instead of offering to finish.
 */
function Celebration(props: {
  files: number;
  left: number;
  next?: { title: string; href: string };
  threads: number;
  canFinish: boolean;
  onFinish: () => void;
  onClose: () => void;
}) {
  const pieces = Array.from({ length: 40 }, (_, i) => ({
    left: `${(i * 37) % 100}%`,
    delay: `${(i % 10) * 60}ms`,
    hue: (i * 47) % 360,
    drift: `${((i * 53) % 120) - 60}px`,
  }));
  const more = () => props.left > 0;
  return (
    <div class="celebration" role="status">
      <Show when={!more()}>
        <div class="confetti" aria-hidden="true">
          <For each={pieces}>
            {(p) => <i style={{ left: p.left, "animation-delay": p.delay, background: `hsl(${p.hue} 80% 55%)`, "--drift": p.drift }} />}
          </For>
        </div>
      </Show>
      <div class="celebration-card">
        <div class="celebration-title">{more() ? "This slice is viewed" : `All ${props.files} files viewed`}</div>
        <Show when={!more()}>
          <div class="muted">
            {props.threads === 0 ? "No comments left." : props.threads === 1 ? "1 comment thread." : `${props.threads} comment threads.`}
          </div>
        </Show>
        <div class="celebration-actions">
          <button class="button" onClick={props.onClose}>
            Keep reading
          </button>
          <Show
            when={more() && props.next}
            fallback={
              <Show when={props.canFinish && !more()}>
                <button class="button primary" onClick={props.onFinish}>
                  Finish review
                </button>
              </Show>
            }
          >
            <A class="button primary" href={props.next!.href} onClick={props.onClose}>
              Go to {props.next!.title}
            </A>
          </Show>
        </div>
      </div>
    </div>
  );
}

// Per-browser preferences. Storage may be unavailable (private windows), and
// every server port is a new origin, so these are conveniences only.
function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // ignore
  }
}
