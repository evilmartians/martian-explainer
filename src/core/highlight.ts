import { createHighlighter, bundledLanguages, type Highlighter } from "shiki";
import type { DiffFile, Hunk } from "./types.ts";
import { SYNTAX_DARK, SYNTAX_LIGHT } from "./syntaxColors.ts";

const THEMES = { light: "github-light-default", dark: "github-dark-default" } as const;

let highlighterPromise: Promise<Highlighter> | null = null;

function getHighlighter(): Promise<Highlighter> {
  highlighterPromise ??= createHighlighter({ themes: Object.values(THEMES), langs: [] });
  return highlighterPromise;
}

const EXT_TO_LANG: Record<string, string> = {
  js: "javascript", mjs: "javascript", cjs: "javascript", jsx: "jsx",
  ts: "typescript", mts: "typescript", cts: "typescript", tsx: "tsx",
  json: "json", md: "markdown", html: "html", css: "css", scss: "scss",
  yml: "yaml", yaml: "yaml", toml: "toml", sh: "bash", bash: "bash", zsh: "bash",
  py: "python", rb: "ruby", erb: "erb", go: "go", rs: "rust", java: "java", kt: "kotlin",
  swift: "swift", c: "c", h: "c", cpp: "cpp", hpp: "cpp", cs: "csharp", php: "php",
  sql: "sql", xml: "xml", svg: "xml", vue: "vue", svelte: "svelte", ex: "elixir", exs: "elixir",
  dockerfile: "dockerfile", graphql: "graphql", gql: "graphql", tf: "terraform", lua: "lua",
};

export function languageFor(path: string): string | null {
  const base = path.split("/").pop() ?? path;
  if (/^Dockerfile/i.test(base)) return "dockerfile";
  if (base === "Gemfile" || base === "Rakefile") return "ruby";
  const ext = base.includes(".") ? base.split(".").pop()!.toLowerCase() : "";
  const lang = EXT_TO_LANG[ext];
  return lang && lang in bundledLanguages ? lang : null;
}

/**
 * Fills `line.html` for every line of every hunk. Each hunk is highlighted as
 * two blocks (old side and new side) so tokens get the context of their
 * neighbours; context lines take the new-side result.
 */
export async function highlightDiff(files: DiffFile[]): Promise<void> {
  const highlighter = await getHighlighter();
  for (const file of files) {
    const lang = languageFor(file.path);
    if (lang && !highlighter.getLoadedLanguages().includes(lang)) {
      await highlighter.loadLanguage(lang as any);
    }
    for (const hunk of file.hunks) highlightHunk(highlighter, hunk, lang);
  }
}

function highlightHunk(highlighter: Highlighter, hunk: Hunk, lang: string | null) {
  if (!lang) {
    for (const line of hunk.lines) line.html = escapeHtml(line.text);
    return;
  }
  const oldIdx = hunk.lines.map((l, i) => (l.kind !== "add" ? i : -1)).filter((i) => i >= 0);
  const newIdx = hunk.lines.map((l, i) => (l.kind !== "del" ? i : -1)).filter((i) => i >= 0);
  const render = (indexes: number[]) => {
    const html = highlightBlock(highlighter, indexes.map((i) => hunk.lines[i].text), lang);
    indexes.forEach((lineIndex, k) => (hunk.lines[lineIndex].html = html[k]));
  };
  // Old side first so that context lines end up with the new-side rendering.
  render(oldIdx);
  render(newIdx);
}

/** Highlights a whole file (for expanded context), one HTML string per line. */
export async function highlightFile(path: string, lines: string[]): Promise<string[]> {
  const highlighter = await getHighlighter();
  const lang = languageFor(path);
  if (!lang) return lines.map(escapeHtml);
  if (!highlighter.getLoadedLanguages().includes(lang)) await highlighter.loadLanguage(lang as any);
  return highlightBlock(highlighter, lines, lang);
}

/**
 * One HTML string per line. A diff of whole files has tens of thousands of
 * lines, so the markup is kept small: text in the themes' foreground colours
 * (`.diff-table .code` has them) gets no span, nor does whitespace, and
 * neighbouring tokens of one colour share a span.
 */
function highlightBlock(highlighter: Highlighter, lines: string[], lang: string): string[] {
  const tokens = highlighter.codeToTokensWithThemes(lines.join("\n"), { lang: lang as any, themes: THEMES });
  const fgLight = highlighter.getTheme(THEMES.light).fg.toLowerCase();
  const fgDark = highlighter.getTheme(THEMES.dark).fg.toLowerCase();
  return lines.map((_, k) => {
    const runs: Array<{ style: string | null; text: string }> = [];
    for (const t of tokens[k] ?? []) {
      const light = t.variants.light?.color?.toLowerCase() ?? fgLight;
      const dark = t.variants.dark?.color?.toLowerCase() ?? fgDark;
      const style = t.content.trim() && (light !== fgLight || dark !== fgDark) ? `--l:${SYNTAX_LIGHT[light] ?? light};--d:${SYNTAX_DARK[dark] ?? dark}` : null;
      const last = runs[runs.length - 1];
      if (last && (last.style === style || !t.content.trim())) last.text += t.content;
      else runs.push({ style, text: t.content });
    }
    return runs.map((r) => (r.style ? `<span style="${r.style}">${escapeHtml(r.text)}</span>` : escapeHtml(r.text))).join("");
  });
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
