import { For, Match, Show, Switch, createMemo, createResource, createSignal } from "solid-js";
import type { DiffFile } from "../../core/types.ts";
import { imageType } from "../../core/image.ts";
import { endpoint } from "../address.ts";

type Side = "old" | "new";
type Mode = "2-up" | "swipe" | "onion";

const MODES: Array<[Mode, string]> = [
  ["2-up", "2-up"],
  ["swipe", "Swipe"],
  ["onion", "Onion skin"],
];

/** One version of an image, loaded and measured. `bytes` is null when the server did not tell the size. */
interface Loaded {
  side: Side;
  url: string;
  bytes: number | null;
  width: number;
  height: number;
}

/**
 * The body of a binary file's diff. An image is shown as it was and as it is
 * now, the way GitHub does: side by side, or one over the other with a swipe
 * line or as an onion skin. An added or deleted image is shown alone. Anything
 * else, and an image whose content the server cannot find (see `readBlob`),
 * gets the "not shown" note.
 *
 * It is made for one file and holds what it loaded and how it is set (the
 * mode, the sliders) for that file alone: `Diff` makes a new one when the
 * file changes.
 */
export function ImageDiff(props: { file: DiffFile; round?: string; wholeChange?: boolean }) {
  /** The URL of one side, or false when the diff has no image there. It names the content (`v`), so the browser keeps the image. */
  const request = (side: Side) => {
    const f = props.file;
    const id = side === "old" ? f.oldBlob : f.newBlob;
    if (!id || !imageType(side === "old" ? f.oldPath : f.path)) return false;
    const q = new URLSearchParams({ path: f.path, side, v: id });
    if (props.round) q.set("round", props.round);
    if (props.wholeChange) q.set("full", "1");
    return endpoint(`blob?${q}`);
  };
  // The <img> shows the server's URL itself: opened in a tab of its own, an SVG stays in the sandbox the server puts it in.
  const load = async (url: string, side: Side): Promise<Loaded | null> => {
    const img = new Image();
    img.src = url;
    const size = fetch(url, { method: "HEAD" }).then(
      (res) => (res.ok && res.headers.has("content-length") ? Number(res.headers.get("content-length")) : null),
      () => null,
    );
    // No content on the server, or a file the browser cannot draw (broken, or not the format its name says): not shown.
    const drawn = await img.decode().then(
      () => true,
      () => false,
    );
    return drawn ? { side, url, bytes: await size, width: img.naturalWidth, height: img.naturalHeight } : null;
  };
  const [before] = createResource(() => request("old"), (url) => load(url, "old"));
  const [after] = createResource(() => request("new"), (url) => load(url, "new"));
  const loading = () => before.loading || after.loading;
  const images = createMemo(() => [before(), after()].filter((i): i is Loaded => !!i));
  const [mode, setMode] = createSignal<Mode>("2-up");

  return (
    <Show when={!loading()} fallback={<div class="diff-note">Loading the image…</div>}>
      <Show when={images().length > 0} fallback={<div class="diff-note">Binary file not shown.</div>}>
        <div class="image-diff">
          <Show when={images().length === 2}>
            <div class="segmented image-modes">
              <For each={MODES}>{([m, label]) => <button classList={{ active: mode() === m }} onClick={() => setMode(m)}>{label}</button>}</For>
            </div>
          </Show>
          <Switch>
            <Match when={images().length === 2 && mode() !== "2-up"}>
              <Overlay before={images()[0]} after={images()[1]} onion={mode() === "onion"} />
            </Match>
            <Match when={true}>
              <div class="image-sides">
                <For each={images()}>{(image) => <Picture image={image} label={props.file.status === "modified" || props.file.status === "renamed"} />}</For>
              </div>
            </Match>
          </Switch>
        </div>
      </Show>
    </Show>
  );
}

/** One version on its own: the image in a frame of its side's colour, its size under it. */
function Picture(props: { image: Loaded; label: boolean }) {
  return (
    <figure class={`image-side image-${props.image.side}`}>
      <img src={props.image.url} alt={props.image.side === "old" ? "The image before the change" : "The image after the change"} />
      <figcaption>
        <Show when={props.label}>
          <span class="image-label">{props.image.side === "old" ? "Before" : "After"}</span>
        </Show>
        <Size image={props.image} />
      </figcaption>
    </figure>
  );
}

function Size(props: { image: Loaded }) {
  return (
    <span class="image-size">
      {props.image.width} × {props.image.height}
      <Show when={props.image.bytes !== null}> · {formatBytes(props.image.bytes!)}</Show>
    </span>
  );
}

/** A stage narrower than this is widened to it, so the swipe line of an icon can be caught. */
const MIN_STAGE = 96;

/**
 * Both versions in one place, at one scale and from one corner, so a change of
 * the canvas size shows as such. Swipe: the old image left of the line, the
 * new one right of it; the line follows the pointer dragged over the image,
 * and the slider's thumb. Onion skin: the new image over the old one, as
 * opaque as its slider says. Each mode keeps its own setting.
 */
function Overlay(props: { before: Loaded; after: Loaded; onion: boolean }) {
  const [line, setLine] = createSignal(50);
  const [opacity, setOpacity] = createSignal(50);
  const width = () => Math.max(props.before.width, props.after.width, 1);
  const height = () => Math.max(props.before.height, props.after.height, 1);
  // An image without a size of its own (some SVGs) takes the whole stage.
  const share = (image: Loaded) => (image.width ? `${(image.width / width()) * 100}%` : "100%");
  // Small images are drawn larger, but never taller than the stage may be.
  const least = () => Math.min(MIN_STAGE, Math.max(width(), (MIN_STAGE * width()) / height()));
  const drag = (e: PointerEvent & { currentTarget: HTMLElement }) => {
    // Only a press that began on the stage moves the line.
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const box = e.currentTarget.getBoundingClientRect();
    setLine(Math.round(Math.min(100, Math.max(0, ((e.clientX - box.left) / box.width) * 100))));
  };

  return (
    <div class="image-overlay">
      <div
        class="image-stage"
        classList={{ swipe: !props.onion, enlarged: width() < least() }}
        style={{ width: `min(100%, max(${least()}px, min(${width()}px, 60vh * ${width() / height()})))`, "aspect-ratio": `${width()} / ${height()}` }}
        onPointerDown={(e) => {
          if (props.onion || e.button !== 0) return;
          e.preventDefault(); // no native image drag
          e.currentTarget.setPointerCapture(e.pointerId);
          drag(e);
        }}
        onPointerMove={drag}
      >
        <div class="image-layer">
          <img src={props.before.url} alt="The image before the change" style={{ width: share(props.before) }} draggable={false} />
        </div>
        <div class="image-layer" style={props.onion ? { opacity: opacity() / 100 } : { "clip-path": `inset(0 0 0 ${line()}%)` }}>
          <img src={props.after.url} alt="The image after the change" style={{ width: share(props.after) }} draggable={false} />
        </div>
        <Show when={!props.onion}>
          <div class="image-divider" style={{ left: `${line()}%` }} />
        </Show>
      </div>
      {/* Swipe: the thumb is the line, with the old image on its left. Onion skin: from the old image to the new one. */}
      <label class="image-slider">
        <span class="image-label image-old">Before</span>
        <input
          type="range"
          min="0"
          max="100"
          value={props.onion ? opacity() : line()}
          aria-label={props.onion ? "How opaque the new image is" : "Where the line between the old and the new image is"}
          onInput={(e) => (props.onion ? setOpacity : setLine)(Number(e.currentTarget.value))}
        />
        <span class="image-label image-new">After</span>
      </label>
      <div class="image-sizes">
        <Size image={props.before} />
        <span class="muted">→</span>
        <Size image={props.after} />
      </div>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 1024 ? `${kb.toFixed(kb < 10 ? 1 : 0)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}
