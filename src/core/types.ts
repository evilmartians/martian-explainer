// Data model shared by the server and the UI. Everything the UI needs for a
// review is one `Review` object fetched from `/api/review`.

export interface Review {
  subject: string;
  createdAt: string;
  aspects: Aspect[];
  diff: DiffFile[];
}

export interface Aspect {
  /** Stable id derived from the file name, e.g. `01-high-level`. */
  id: string;
  /** The `#` heading of the aspect file; the question shown in the UI. */
  question: string;
  summaryHtml: string;
  /** Details split into prose and embedded diffs (`@diff` references). */
  details: DetailsBlock[];
}

export type DetailsBlock =
  | { type: "html"; html: string }
  | { type: "diff"; ref: DiffRef; file: DiffFile | null };

export interface DiffRef {
  path: string;
  from?: number;
  to?: number;
}

export type DiffStatus = "added" | "deleted" | "modified" | "renamed";

export interface DiffFile {
  /** Path after the change (the old path for deleted files). */
  path: string;
  oldPath: string;
  status: DiffStatus;
  binary: boolean;
  /** Lock files, generated files and similar: collapsed by default in the UI. */
  noise: boolean;
  hunks: Hunk[];
  additions: number;
  deletions: number;
}

export interface Hunk {
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export type LineKind = "context" | "add" | "del";

export interface DiffLine {
  kind: LineKind;
  oldNumber: number | null;
  newNumber: number | null;
  text: string;
  /** Syntax-highlighted `text` as HTML spans; filled in by the server. */
  html: string;
}
