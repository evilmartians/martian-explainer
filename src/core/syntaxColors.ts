/**
 * Token colours of the themes in highlight.ts (GitHub's Primer themes) that fall short on a diff: the few under
 * APCA Lc 60 on the page or on added and removed lines (--bg, --add-bg, --del-bg in ui/styles.css) are made
 * lighter until they reach it, hue kept, chroma eased only where sRGB runs out. In the light theme every token
 * already reaches it. Keys are the themes' colours, lower case. Check again when those backgrounds change.
 */
export const SYNTAX_LIGHT: Record<string, string> = {};

export const SYNTAX_DARK: Record<string, string> = {
  /* comments (Lc 41 before) */
  "#8b949e": "oklch(0.778 0.018 250.9)",
  /* keywords (Lc 50 before) */
  "#ff7b72": "oklch(0.792 0.119 25.8)",
};
