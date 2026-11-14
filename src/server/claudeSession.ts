import { jsonLines, projectPath, type AgentSession, type OpenSession } from "./session.ts";

/** The lines of `claude --output-format stream-json` this reads. */
interface StreamLine {
  type?: string;
  subtype?: string;
  event?: { type?: string; delta?: { type?: string; text?: string } };
  /** A complete assistant message, tool calls with their input included. */
  message?: { content?: Array<{ type?: string; name?: string; input?: { file_path?: string; pattern?: string } }> };
  result?: unknown;
  is_error?: boolean;
}

interface Turn {
  resolve: (text: string) => void;
  reject: (err: Error) => void;
  onText: (soFar: string) => void;
  onActivity: (activity: string) => void;
  text: string;
}

/** A call of one of the tools the session has, as the reviewer reads it. */
function describe(cwd: string, name?: string, input: { file_path?: string; pattern?: string } = {}): string | null {
  if (name === "Read" && input.file_path) return `Reading ${projectPath(cwd, input.file_path)}`;
  if (name === "Grep" && input.pattern) return `Searching for ${input.pattern}`;
  if (name === "Glob" && input.pattern) return `Looking for ${input.pattern}`;
  return null;
}

/**
 * A headless Claude Code session (`claude -p` with streaming input and
 * output) that can only read the project. It is not saved among the user's
 * sessions and starts no MCP servers.
 */
export const openClaude: OpenSession = ({ cwd, instructions, model, log }): AgentSession => {
  let turn: Turn | null = null;
  let gone: Error | null = null;
  const settle = () => {
    const t = turn;
    turn = null;
    return t;
  };
  const proc = jsonLines(
    "claude",
    [
      "-p",
      "--input-format", "stream-json", "--output-format", "stream-json", "--include-partial-messages", "--verbose",
      "--tools", "Read", "Grep", "Glob",
      "--allowedTools", "Read", "Grep", "Glob",
      "--system-prompt", instructions,
      "--no-session-persistence", "--strict-mcp-config",
      ...(model ? ["--model", model] : []),
    ],
    { cwd, log },
    (message) => {
      const line = message as StreamLine;
      if (!turn) return;
      if (line.type === "stream_event" && line.event?.type === "message_start") {
        // A new response (the first, or one after a tool call): what was written so far was not the answer.
        if (turn.text) turn.onText((turn.text = ""));
      } else if (line.type === "stream_event" && line.event?.delta?.type === "text_delta") {
        turn.text += line.event.delta.text ?? "";
        turn.onText(turn.text);
      } else if (line.type === "assistant") {
        for (const block of line.message?.content ?? []) {
          const activity = block.type === "tool_use" ? describe(cwd, block.name, block.input) : null;
          if (activity) turn.onActivity(activity);
        }
      } else if (line.type === "result") {
        const t = settle()!;
        if (line.is_error || typeof line.result !== "string") t.reject(new Error(`claude failed: ${String(line.result ?? line.subtype)}`));
        else t.resolve(line.result);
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
        turn = { resolve, reject, onText, onActivity, text: "" };
        proc.send({ type: "user", message: { role: "user", content: text } });
      }),
    stop: () => proc.kill(),
  };
};
