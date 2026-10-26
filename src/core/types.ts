// Data model shared by the server and the UI. Everything the UI needs for a
// review is one `Review` object fetched from `/api/review`.

export interface Review {
  subject: string;
  createdAt: string;
  aspects: Aspect[];
  /** Questions of the aspects `aspects.md` declares but the agent has not written yet. */
  pending: string[];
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
  /**
   * Line count of the new version when its full text is available (see
   * `source.ts`), so the UI can expand the context around hunks. Absent otherwise.
   */
  lineCount?: number;
}

/**
 * Unchanged new-file lines `start..end` before a hunk (or after the last one);
 * empty when `end < start`. The old-file number of line `n` is `n + offset`.
 */
export interface Gap {
  start: number;
  end: number;
  offset: number;
}

/** `GET /api/source?path=` - the new version of a file, highlighted. */
export interface Source {
  lines: Array<{ text: string; html: string }>;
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

// Comment threads. They live only in the server's memory for the session.

export type Anchor = LineAnchor | TextAnchor;

/** A line of the diff. Deleted lines are on the `old` side, everything else on `new`. */
export interface LineAnchor {
  kind: "line";
  file: string;
  side: "old" | "new";
  line: number;
}

/** A piece of an aspect's text, identified by the quoted text itself. */
export interface TextAnchor {
  kind: "text";
  aspect: string;
  quote: string;
}

export interface Message {
  id: number;
  author: "user" | "agent";
  text: string;
  /** `text` rendered as markdown; filled in by the server. */
  html: string;
  createdAt: string;
}

export interface Thread {
  id: number;
  anchor: Anchor;
  messages: Message[];
}

/** `GET /api/threads` */
export interface ThreadsState {
  threads: Thread[];
  /** The agent has called `mex wait` recently. */
  agentConnected: boolean;
  /** "Finish review" was pressed. */
  finished: boolean;
}

/** What `mex wait` prints, one JSON object per call. */
export type AgentEvent =
  | { type: "comment"; id: number; anchor: Anchor; text: string; history: Array<{ author: Message["author"]; text: string }> }
  | { type: "regenerate"; aspect: string; note: string }
  | { type: "finished" }
  | { type: "timeout" };
