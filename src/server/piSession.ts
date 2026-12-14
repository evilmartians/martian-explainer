import { jsonLines, projectPath, type AgentSession, type OpenSession } from "./session.ts";

/** The records this reads from `pi --mode rpc`. */
interface RecordLine {
  type?: string;
  id?: string;
  success?: boolean;
  error?: string;
  data?: { disposition?: string };
  aborted?: boolean;
  assistantMessageEvent?: { type?: string; delta?: string };
  message?: { role?: string; stopReason?: string; errorMessage?: string; content?: Array<{ type?: string; text?: string }> };
  toolName?: string;
  args?: { path?: unknown; pattern?: unknown };
}

interface Turn {
  id: string;
  resolve: (text: string) => void;
  reject: (err: Error) => void;
  onText: (soFar: string) => void;
  onActivity: (activity: string) => void;
  text: string;
  error?: string;
}

/** A headless, read-only Pi session. Prompts are accepted before their answers are ready. */
export const openPi: OpenSession = ({ cwd, instructions, model, log }): AgentSession => {
  let turn: Turn | null = null;
  let gone: Error | null = null;
  let nextId = 0;
  const settle = () => {
    const t = turn;
    turn = null;
    return t;
  };
  const proc = jsonLines(
    "pi",
    [
      "--mode", "rpc", "--no-session", "--tools", "read,grep,find,ls",
      "--no-extensions", "--no-mcp", "--no-skills", "--no-prompt-templates",
      "--append-system-prompt", instructions,
      ...(model ? ["--model", model] : []),
    ],
    { cwd, log },
    (message) => {
      if (!turn) return;
      const line = message as RecordLine;
      const event = line.assistantMessageEvent;
      if (line.type === "response" && line.id === turn.id) {
        if (!line.success || line.data?.disposition === "handled") settle()?.reject(new Error(`pi failed: ${line.error ?? "no prompt started"}`));
      } else if (line.type === "message_start" && line.message?.role === "assistant") {
        turn.error = undefined;
        if (turn.text) turn.onText((turn.text = ""));
      } else if (line.type === "message_update" && event?.type === "text_delta") {
        turn.text += event.delta ?? "";
        turn.onText(turn.text);
      } else if (line.type === "message_end" && line.message?.role === "assistant") {
        const { stopReason, errorMessage, content } = line.message;
        if (stopReason === "error" || stopReason === "aborted" || stopReason === "length") turn.error = errorMessage ?? stopReason;
        const text = content?.filter((block) => block.type === "text").map((block) => block.text).join("") ?? "";
        if (text !== turn.text) turn.onText((turn.text = text));
      } else if (line.type === "tool_execution_start") {
        // Text before a tool call was not the answer.
        if (turn.text) turn.onText((turn.text = ""));
        // Pi emits these arguments before validating them.
        const { path, pattern } = line.args ?? {};
        if (line.toolName === "read" && typeof path === "string" && path) turn.onActivity(`Reading ${projectPath(cwd, path)}`);
        if (line.toolName === "grep" && typeof pattern === "string" && pattern) turn.onActivity(`Searching for ${pattern}`);
        if (line.toolName === "find" && typeof pattern === "string" && pattern) turn.onActivity(`Looking for ${pattern}`);
        if (line.toolName === "ls" && (path === undefined || typeof path === "string")) turn.onActivity(path ? `Listing ${projectPath(cwd, path)}` : "Listing files");
      } else if (line.type === "agent_settled") {
        // `agent_end` can be followed by a retry; only `agent_settled` is final.
        const t = settle()!;
        if (line.aborted || t.error) t.reject(new Error(`pi failed: ${t.error ?? "aborted"}`));
        else t.resolve(t.text);
      }
    },
    (err) => {
      gone = err;
      settle()?.reject(err);
    },
  );
  return {
    ask: (text, onText = () => {}, onActivity = () => {}) =>
      new Promise((resolve, reject) => {
        if (gone) return reject(gone);
        const id = String(++nextId);
        turn = { id, resolve, reject, onText, onActivity, text: "" };
        proc.send({ id, type: "prompt", message: text });
      }),
    stop: () => proc.kill(),
  };
};
