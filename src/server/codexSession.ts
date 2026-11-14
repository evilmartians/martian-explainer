import { jsonLines, projectPath, type AgentSession, type OpenSession } from "./session.ts";

/** The messages of `codex app-server` (JSON-RPC without the `jsonrpc` field) this reads. */
interface Incoming {
  id?: number;
  method?: string;
  result?: { thread?: { id?: string } };
  error?: { message?: string };
  params?: {
    itemId?: string;
    delta?: string;
    item?: { type?: string; id?: string; text?: string; phase?: string | null; command?: string; commandActions?: CommandAction[] };
    turn?: { status?: string; error?: { message?: string } | null };
  };
}

/** What Codex takes a shell command to be doing. */
interface CommandAction {
  type?: string;
  command?: string;
  path?: string | null;
  query?: string | null;
}

/** A shell command of the session, as the reviewer reads it. */
function describe(cwd: string, command = "", actions: CommandAction[] = []): string | null {
  const action = actions.at(-1);
  if (action?.type === "read" && action.path) return `Reading ${projectPath(cwd, action.path)}`;
  if (action?.type === "search" && action.query) return `Searching for ${action.query}`;
  if (action?.type === "listFiles") return `Listing ${action.path ? projectPath(cwd, action.path) : "files"}`;
  const plain = action?.command ?? command;
  return plain ? `Running ${plain}` : null;
}

interface Turn {
  resolve: (text: string) => void;
  reject: (err: Error) => void;
  onText: (soFar: string) => void;
  onActivity: (activity: string) => void;
  /** The agent message being written, unless it is a note about what the agent is about to do. */
  item?: string;
  text: string;
  /** The last complete agent message: the answer once the turn completes. */
  answer?: string;
}

/**
 * A Codex thread on `codex app-server` (experimental in Codex, so a newer
 * version may speak differently; then `ask` fails). It runs in the read-only
 * sandbox, never asks for approval and is not saved among the user's sessions.
 */
export const openCodex: OpenSession = ({ cwd, instructions, model, log }): AgentSession => {
  let turn: Turn | null = null;
  let gone: Error | null = null;
  let nextId = 0;
  const calls = new Map<number, { resolve: (result: Incoming["result"]) => void; reject: (err: Error) => void }>();
  const settle = () => {
    const t = turn;
    turn = null;
    return t;
  };
  const proc = jsonLines(
    "codex",
    ["app-server"],
    { cwd, log },
    (message) => {
      const m = message as Incoming;
      if (m.id !== undefined && m.method) {
        // The server asks us something (an approval): there is nobody to ask.
        return proc.send({ id: m.id, error: { code: -32601, message: "not supported" } });
      }
      if (m.id !== undefined) {
        const call = calls.get(m.id);
        calls.delete(m.id);
        if (m.error) call?.reject(new Error(`codex failed: ${m.error.message ?? "unknown error"}`));
        else call?.resolve(m.result);
        return;
      }
      if (!turn) return;
      const item = m.params?.item;
      if (m.method === "item/started" && item?.type === "agentMessage") {
        // "I'll read the file" before a command is commentary, not the answer.
        turn.item = item.phase === "commentary" ? undefined : item.id;
        if (turn.text) turn.onText((turn.text = ""));
      } else if (m.method === "item/started" && item?.type === "commandExecution") {
        const activity = describe(cwd, item.command, item.commandActions);
        if (activity) turn.onActivity(activity);
      } else if (m.method === "item/agentMessage/delta" && m.params?.itemId === turn.item) {
        turn.text += m.params?.delta ?? "";
        turn.onText(turn.text);
      } else if (m.method === "item/completed" && item?.type === "agentMessage" && item.phase !== "commentary") {
        turn.answer = item.text;
      } else if (m.method === "turn/completed") {
        const t = settle()!;
        const failed = m.params?.turn?.status !== "completed" || !t.answer;
        if (failed) t.reject(new Error(`codex failed: ${m.params?.turn?.error?.message ?? `turn ${m.params?.turn?.status} without an answer`}`));
        else t.resolve(t.answer!);
      }
    },
    (err) => {
      gone = err;
      for (const call of calls.values()) call.reject(err);
      calls.clear();
      settle()?.reject(err);
    },
  );
  const call = (method: string, params: unknown) =>
    new Promise<Incoming["result"]>((resolve, reject) => {
      if (gone) return reject(gone);
      const id = ++nextId;
      calls.set(id, { resolve, reject });
      proc.send({ id, method, params });
    });

  const thread = (async () => {
    await call("initialize", { clientInfo: { name: "mex", title: "mex", version: "0" } });
    proc.send({ method: "initialized" });
    const started = await call("thread/start", {
      cwd,
      sandbox: "read-only",
      approvalPolicy: "never",
      ephemeral: true,
      developerInstructions: instructions,
      ...(model ? { model } : {}),
    });
    if (!started?.thread?.id) throw new Error("codex failed: thread/start returned no thread");
    return started.thread.id;
  })();
  thread.catch(() => {}); // reported by the first `ask`

  return {
    ask: async (text, onText = () => {}, onActivity = () => {}) => {
      const threadId = await thread;
      return new Promise<string>((resolve, reject) => {
        turn = { resolve, reject, onText, onActivity, text: "" };
        call("turn/start", { threadId, input: [{ type: "text", text }] }).catch((err) => settle()?.reject(err));
      });
    },
    stop: () => proc.kill(),
  };
};
