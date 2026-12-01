import { For, Show, createEffect, createSignal } from "solid-js";
import type { DiffFile } from "../../core/types.ts";
import { ChevronDownIcon } from "../icons.tsx";

export type TreeNode = { kind: "dir"; name: string; path: string; children: TreeNode[] } | { kind: "file"; name: string; file: DiffFile };

/**
 * The files as a directory tree: directories first, then files, both by name;
 * a directory holding only one directory is joined with it (`src/ui/pages`).
 */
export function buildTree(files: DiffFile[]): TreeNode[] {
  type Dir = { dirs: Map<string, Dir>; files: DiffFile[] };
  const root: Dir = { dirs: new Map(), files: [] };
  for (const file of files) {
    const parts = file.path.split("/");
    let dir = root;
    for (const part of parts.slice(0, -1)) {
      let next = dir.dirs.get(part);
      if (!next) dir.dirs.set(part, (next = { dirs: new Map(), files: [] }));
      dir = next;
    }
    dir.files.push(file);
  }
  const byName = (a: string, b: string) => a.localeCompare(b);
  const nodes = (dir: Dir, prefix: string): TreeNode[] => [
    ...[...dir.dirs.keys()].sort(byName).map((name): TreeNode => {
      let sub = dir.dirs.get(name)!;
      let joined = name;
      while (sub.files.length === 0 && sub.dirs.size === 1) {
        const [[next, inner]] = sub.dirs;
        joined += "/" + next;
        sub = inner;
      }
      const path = prefix + joined;
      return { kind: "dir", name: joined, path, children: nodes(sub, path + "/") };
    }),
    ...[...dir.files]
      .sort((a, b) => byName(a.path, b.path))
      .map((file): TreeNode => ({ kind: "file", name: file.path.split("/").at(-1)!, file })),
  ];
  return nodes(root, "");
}

/** The files of `nodes` in the order the tree shows them. */
export function treeFiles(nodes: TreeNode[]): DiffFile[] {
  return nodes.flatMap((n) => (n.kind === "file" ? [n.file] : treeFiles(n.children)));
}

interface TreeProps {
  nodes: TreeNode[];
  current: string | undefined;
  isViewed: (file: DiffFile) => boolean;
  setViewed: (files: DiffFile[], viewed: boolean) => void;
  threadCount: (path: string) => number;
  onSelect: (file: DiffFile) => void;
}

/** The sidebar tree of the Code page: viewed checkboxes, stats and comment counts per file. */
export function FileTree(props: TreeProps) {
  const [closed, setClosed] = createSignal(new Set<string>());
  const toggleDir = (path: string) =>
    setClosed((s) => {
      const next = new Set(s);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  return (
    <ul class="tree" role="tree">
      <Nodes {...props} depth={0} closed={closed()} toggleDir={toggleDir} />
    </ul>
  );
}

function Nodes(props: TreeProps & { depth: number; closed: Set<string>; toggleDir: (path: string) => void }) {
  return (
    <For each={props.nodes}>
      {(node) =>
        node.kind === "dir" ? (
          <DirNode {...props} node={node} />
        ) : (
          <FileNode {...props} file={node.file} name={node.name} />
        )
      }
    </For>
  );
}

function DirNode(props: TreeProps & { node: TreeNode & { kind: "dir" }; depth: number; closed: Set<string>; toggleDir: (path: string) => void }) {
  const files = () => treeFiles(props.node.children);
  const viewed = () => files().filter(props.isViewed).length;
  const open = () => !props.closed.has(props.node.path);
  return (
    <li role="treeitem" aria-expanded={open()}>
      <div class="tree-row tree-dir" style={{ "--depth": props.depth }} onClick={() => props.toggleDir(props.node.path)}>
        <label class="viewed-hit" onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            class="viewed-check"
            title="Mark all files in this directory as viewed"
            checked={viewed() === files().length}
            ref={(el) => createEffect(() => (el.indeterminate = viewed() > 0 && viewed() < files().length))}
            onChange={(e) => props.setViewed(files(), e.currentTarget.checked)}
          />
        </label>
        <span class="tree-chevron" classList={{ closed: !open() }}>
          <ChevronDownIcon />
        </span>
        <span class="tree-name">{props.node.name}</span>
        <Show when={!open()}>
          <span class="tree-meta muted">
            {viewed()}/{files().length}
          </span>
        </Show>
      </div>
      <Show when={open()}>
        <ul role="group">
          <Nodes {...props} nodes={props.node.children} depth={props.depth + 1} />
        </ul>
      </Show>
    </li>
  );
}

function FileNode(props: TreeProps & { file: DiffFile; name: string; depth: number }) {
  const viewed = () => props.isViewed(props.file);
  const current = () => props.current === props.file.path;
  let row!: HTMLDivElement;
  // Keep the file being read visible in a long tree, scrolling the tree only
  // (scrollIntoView would scroll the page as well).
  createEffect(() => {
    const box = current() && row.closest(".tree-scroll");
    if (!box) return;
    const r = row.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (r.top < b.top) box.scrollTop -= b.top - r.top;
    else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom;
  });
  return (
    <li role="treeitem">
      <div
        ref={row}
        class="tree-row tree-file"
        classList={{ current: current(), viewed: viewed(), noise: props.file.noise }}
        style={{ "--depth": props.depth }}
        title={props.file.status === "renamed" ? `${props.file.oldPath} → ${props.file.path}` : props.file.path}
        onClick={() => props.onSelect(props.file)}
      >
        <label class="viewed-hit" onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            class="viewed-check"
            title="Viewed (v)"
            checked={viewed()}
            onChange={(e) => props.setViewed([props.file], e.currentTarget.checked)}
          />
        </label>
        <span class={`tree-status status-${props.file.status}`} title={props.file.status}>
          {props.file.status[0].toUpperCase()}
        </span>
        <span class="tree-name">{props.name}</span>
        <Show when={props.threadCount(props.file.path) > 0}>
          <span class="tree-threads" title="Comment threads">
            {props.threadCount(props.file.path)}
          </span>
        </Show>
        <span class="tree-meta">
          <Show when={props.file.additions > 0}>
            <span class="add">+{props.file.additions}</span>
          </Show>{" "}
          <Show when={props.file.deletions > 0}>
            <span class="del">−{props.file.deletions}</span>
          </Show>
        </span>
      </div>
    </li>
  );
}
