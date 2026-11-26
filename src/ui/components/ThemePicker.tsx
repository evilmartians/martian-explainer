import { For, Show, createSignal, onCleanup, type JSX } from "solid-js";
import { setThemeChoice, themeChoice, type ThemeChoice } from "../theme.ts";

const LABEL: Record<ThemeChoice, string> = { system: "System", light: "Light", dark: "Dark" };

const ICON: Record<ThemeChoice, () => JSX.Element> = {
  system: () => (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <rect x="1.75" y="2.75" width="12.5" height="8.5" rx="1.25" />
      <path d="M5.5 13.75h5M8 11.25v2.5" />
    </svg>
  ),
  light: () => (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="2.75" />
      <path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.06 1.06M11.54 11.54l1.06 1.06M3.4 12.6l1.06-1.06M11.54 4.46l1.06-1.06" />
    </svg>
  ),
  dark: () => (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M13.5 9.6A5.75 5.75 0 0 1 6.4 2.5a5.75 5.75 0 1 0 7.1 7.1Z" />
    </svg>
  ),
};

const CHOICES: ThemeChoice[] = ["system", "light", "dark"];

const CONTRAST = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="6" />
    <path d="M8 2a6 6 0 0 1 0 12Z" class="fill" />
  </svg>
);

export function ThemePicker() {
  const [open, setOpen] = createSignal(false);
  let root!: HTMLDivElement;
  const onDocClick = (e: MouseEvent) => !root.contains(e.target as Node) && setOpen(false);
  const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
  document.addEventListener("mousedown", onDocClick);
  document.addEventListener("keydown", onKey);
  onCleanup(() => {
    document.removeEventListener("mousedown", onDocClick);
    document.removeEventListener("keydown", onKey);
  });
  return (
    <div class="theme-picker" ref={root}>
      <button
        class="theme-toggle"
        classList={{ open: open() }}
        title={`Theme: ${LABEL[themeChoice()]}`}
        aria-label={`Theme: ${LABEL[themeChoice()]}`}
        aria-haspopup="menu"
        aria-expanded={open()}
        onClick={() => setOpen(!open())}
      >
        {CONTRAST()}
      </button>
      <Show when={open()}>
        <div class="theme-menu" role="menu">
          <For each={CHOICES}>
            {(c) => (
              <button
                role="menuitemradio"
                aria-checked={themeChoice() === c}
                classList={{ active: themeChoice() === c }}
                onClick={() => {
                  setThemeChoice(c);
                  setOpen(false);
                }}
              >
                {ICON[c]()}
                <span>{LABEL[c]}</span>
                <Show when={themeChoice() === c}>
                  <span class="theme-check">✓</span>
                </Show>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
