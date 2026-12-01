import { createSignal } from "solid-js";

export type ThemeChoice = "system" | "light" | "dark";

const systemDark = matchMedia("(prefers-color-scheme: dark)");
const [themeChoice, setChoice] = createSignal<ThemeChoice>(localStorage.theme ?? "system");

function apply() {
  const c = themeChoice();
  const root = document.documentElement;
  // The theme changes at once everywhere: without this, controls with colour transitions fade into it while the rest snaps.
  root.classList.add("theme-switching");
  root.classList.toggle("dark", c === "dark" || (c === "system" && systemDark.matches));
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-switching")));
}

systemDark.addEventListener("change", apply);

export { themeChoice };

export function setThemeChoice(c: ThemeChoice) {
  setChoice(c);
  if (c === "system") localStorage.removeItem("theme");
  else localStorage.theme = c;
  apply();
}
