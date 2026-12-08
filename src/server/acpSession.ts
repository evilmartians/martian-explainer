import { jsonLines, projectPath, type AgentSession, type OpenSession } from "./session.ts";

/** An agent that speaks the Agent Client Protocol on its stdin and stdout. */
export interface AcpAgent {
  command: string;
  args: string[];
  /**
   * A session mode of the agent to switch to when it offers one by this name:
   * its own read-only mode, for an agent that does not ask before it writes.
   */
  mode?: string;
}

/** The JSON-RPC 2.0 messages of the protocol this reads (https://agentclientprotocol.com). */
interface Incoming {
  id?: number | string;
  method?: string;
  result?: {
    protocolVersion?: number;
    sessionId?: string;
    modes?: { currentModeId?: string; availableModes?: Array<{ id?: string }> };
    configOptions?: Array<{ id?: string; category?: string; currentValue?: unknown; options?: Array<{ value?: string }> }>;
    stopReason?: string;
  };
  error?: { message?: string };
  params?: {
    update?: ToolCall & { sessionUpdate?: string; content?: { type?: string; text?: string } };
    toolCall?: ToolCall;
    options?: Array<{ optionId?: string; kind?: string }>;
  };
}

interface ToolCall {
  toolCallId?: string;
  title?: string;
  kind?: string;
  status?: string;
  locations?: Array<{ path?: string }>;
  /** What the tool was called with, as the agent has it. */
  rawInput?: { pattern?: unknown };
}

const PROTOCOL_VERSION = 1;

/** The kinds of tool call that change nothing: the only ones the session is allowed. */
const READING = new Set(["read", "search", "think"]);

/**
 * A tool call of the session that is under way, as the reviewer reads it.
 * One that reads or searches is told once the agent says what for: until
 * then its title may be the bare name of the tool (`grep`, in OpenCode).
 */
function describe(cwd: string, call: ToolCall): string | null {
  if (call.status === "completed" || call.status === "failed") return null;
  if (call.kind === "read") {
    const file = call.locations?.[0]?.path;
    return file ? `Reading ${projectPath(cwd, file)}` : null;
  }
  if (call.kind === "search") {
    const pattern = call.rawInput?.pattern;
    return typeof pattern === "string" && pattern ? `Searching for ${pattern}` : null;
  }
  return call.title?.trim() || null;
}

interface Turn {
  resolve: (text: string) => void;
  reject: (err: Error) => void;
  onText: (soFar: string) => void;
  onActivity: (activity: string) => void;
  text: string;
  activity?: string;
}

/**
 * A session of an agent that speaks the Agent Client Protocol. The protocol
 * has no read-only sandbox, so the session is kept from writing by what it
 * does have: the client offers neither its file system nor a terminal, a
 * permission is given only to a tool call that reads, and the agent is put
 * into `agent.mode` when it has that mode. An agent that writes without
 * asking and has no such mode is not held back by any of this.
 *
 * The protocol has no system prompt either: the instructions go in front of
 * the first message.
 */
export const openAcp =
  (agent: AcpAgent): OpenSession =>
  ({ cwd, instructions, model, log }): AgentSession => {
    const name = agent.command;
    let turn: Turn | null = null;
    let gone: Error | null = null;
    let nextId = 0;
    let instructed = false;
    const calls = new Map<number, { resolve: (result: NonNullable<Incoming["result"]>) => void; reject: (err: Error) => void }>();
    /** What is known of each tool call: an update carries only what changed. */
    const toolCalls = new Map<string, ToolCall>();
    const settle = () => {
      const t = turn;
      turn = null;
      return t;
    };
    const known = (call: ToolCall = {}): ToolCall => {
      if (!call.toolCallId) return call;
      const merged = { ...toolCalls.get(call.toolCallId) };
      for (const [key, value] of Object.entries(call)) if (value != null) Object.assign(merged, { [key]: value });
      toolCalls.set(call.toolCallId, merged);
      return merged;
    };
    const send = (message: object) => proc.send({ jsonrpc: "2.0", ...message });

    const proc = jsonLines(
      agent.command,
      agent.args,
      { cwd, log },
      (message) => {
        const m = message as Incoming;
        if (m.id !== undefined && m.method === "session/request_permission") {
          const allowed = READING.has(known(m.params?.toolCall).kind ?? "");
          const option = m.params?.options?.find((o) => o.kind === (allowed ? "allow_once" : "reject_once"));
          return send({ id: m.id, result: { outcome: option?.optionId ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" } } });
        }
        if (m.id !== undefined && m.method) {
          // The agent asks for the client's file system or terminal: it was offered neither.
          return send({ id: m.id, error: { code: -32601, message: "not supported" } });
        }
        if (m.id !== undefined) {
          const call = calls.get(Number(m.id));
          calls.delete(Number(m.id));
          if (m.error) call?.reject(new Error(`${name} failed: ${m.error.message ?? "unknown error"}`));
          else call?.resolve(m.result ?? {});
          return;
        }
        const update = m.params?.update;
        if (!turn || m.method !== "session/update" || !update) return;
        if (update.sessionUpdate === "agent_message_chunk" && update.content?.type === "text") {
          turn.text += update.content.text ?? "";
          turn.onText(turn.text);
        } else if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
          // "I'll read the file" before a tool call was not the answer.
          if (update.sessionUpdate === "tool_call" && turn.text) turn.onText((turn.text = ""));
          const activity = describe(cwd, known(update));
          if (activity && activity !== turn.activity) turn.onActivity((turn.activity = activity));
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
      new Promise<NonNullable<Incoming["result"]>>((resolve, reject) => {
        if (gone) return reject(gone);
        const id = ++nextId;
        calls.set(id, { resolve, reject });
        send({ id, method, params });
      });

    const session = (async () => {
      const initialized = await call("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: "mex", title: "mex", version: "0" },
      });
      if (initialized.protocolVersion !== PROTOCOL_VERSION) throw new Error(`${name} failed: it speaks version ${initialized.protocolVersion} of the Agent Client Protocol, not ${PROTOCOL_VERSION}`);
      const started = await call("session/new", { cwd, mcpServers: [] });
      const sessionId = started.sessionId;
      if (!sessionId) throw new Error(`${name} failed: session/new returned no session`);
      // An agent offers its modes as such or as a configuration option (OpenCode does the latter).
      const option = started.configOptions?.find((o) => o.category === "mode" && o.options?.some((mode) => mode.value === agent.mode));
      if (agent.mode && started.modes?.availableModes?.some((mode) => mode.id === agent.mode)) {
        if (started.modes.currentModeId !== agent.mode) await call("session/set_mode", { sessionId, modeId: agent.mode });
      } else if (agent.mode && option?.id) {
        if (option.currentValue !== agent.mode) await call("session/set_config_option", { sessionId, configId: option.id, value: agent.mode });
      }
      if (model) await call("session/set_config_option", { sessionId, configId: "model", value: model });
      return sessionId;
    })();
    session.catch(() => {}); // reported by the first `ask`

    return {
      ask: async (text, onText = () => {}, onActivity = () => {}) => {
        const sessionId = await session;
        return new Promise<string>((resolve, reject) => {
          turn = { resolve, reject, onText, onActivity, text: "" };
          const prompt = instructed ? text : `${instructions}\n\n${text}`;
          instructed = true;
          call("session/prompt", { sessionId, prompt: [{ type: "text", text: prompt }] }).then(
            (result) => {
              const t = settle();
              if (result.stopReason !== "end_turn") t?.reject(new Error(`${name} failed: the turn ended with ${result.stopReason ?? "no reason"}`));
              else t?.resolve(t.text);
            },
            (err) => settle()?.reject(err),
          );
        });
      },
      stop: () => proc.kill(),
    };
  };
