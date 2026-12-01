import { For, Show, createSignal, onCleanup, type JSX } from "solid-js";
import { setThemeChoice, themeChoice, type ThemeChoice } from "../theme.ts";
import { CheckIcon, DisplayIcon, MoonIcon, SunIcon } from "../icons.tsx";

const LABEL: Record<ThemeChoice, string> = { system: "System", light: "Light", dark: "Dark" };

const ICON: Record<ThemeChoice, () => JSX.Element> = { system: DisplayIcon, light: SunIcon, dark: MoonIcon };

const CHOICES: ThemeChoice[] = ["system", "light", "dark"];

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
        {/* The theme in use, as in the menu. */}
        {ICON[themeChoice()]()}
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
                  <CheckIcon class="theme-check" />
                </Show>
              </button>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}
