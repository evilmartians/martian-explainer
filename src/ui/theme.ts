import { createSignal } from "solid-js";

export type ThemeChoice = "system" | "light" | "dark";

const systemDark = matchMedia("(prefers-color-scheme: dark)");
const [themeChoice, setChoice] = createSignal<ThemeChoice>(localStorage.theme ?? "system");

function apply() {
  const c = themeChoice();
  document.documentElement.classList.toggle("dark", c === "dark" || (c === "system" && systemDark.matches));
}

systemDark.addEventListener("change", apply);

export { themeChoice };

export function setThemeChoice(c: ThemeChoice) {
  setChoice(c);
  if (c === "system") localStorage.removeItem("theme");
  else localStorage.theme = c;
  apply();
}
