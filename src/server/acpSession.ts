import JSON5 from "json5";
import { jsonLines, projectPath, type AgentSession, type OpenSession } from "./session.ts";

/** An agent that speaks the Agent Client Protocol on its stdin and stdout. */
export interface AcpAgent {
  command: string;
  args: string[];
  /**
   * The session mode of the agent that keeps it from writing. The session is
   * switched to it, and fails when the agent does not offer it: without the
   * mode nothing holds back an agent that writes without asking.
   */
  mode?: string;
  /** Variables the agent is started with, on top of the server's own. */
  env?: () => Record<string, string>;
}

/** The mode of OpenCode the answering session runs in: an agent of ours, defined in `opencodeEnv`. */
const OPENCODE_MODE = "mex-answer";

/**
 * Starts OpenCode with one more agent, which may read and search and nothing
 * else. Its built-in `plan` agent is not enough: that one is denied the edit
 * tools only, so a shell command still writes, and the user's configuration
 * may change or remove it. The agent is added to the configuration the user
 * passes the same way, if there is one.
 */
export function opencodeEnv(current: string | undefined = process.env.OPENCODE_CONFIG_CONTENT): Record<string, string> {
  let config: { agent?: Record<string, unknown> };
  try {
    config = JSON5.parse(current || "{}");
    if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error();
  } catch {
    throw new Error("OpenCode could not start: OPENCODE_CONFIG_CONTENT must be a JSON or JSONC object");
  }
  const agent = {
    mode: "primary",
    description: "Answers the comments of a mex review. Reads the project and changes nothing.",
    permission: { "*": "deny", read: "allow", grep: "allow", glob: "allow", list: "allow" },
  };
  return { OPENCODE_CONFIG_CONTENT: JSON.stringify({ ...config, agent: { ...config.agent, [OPENCODE_MODE]: agent } }) };
}

export const OPENCODE: AcpAgent = { command: "opencode", args: ["acp"], mode: OPENCODE_MODE, env: opencodeEnv };

/**
 * Oh My Pi has no mode of its own to put the session into. `--no-tools` makes
 * the list in `--tools` all the tools there are: no MCP, no extensions.
 */
export const OMP: AcpAgent = {
  command: "omp",
  args: ["--mode=acp", "--no-session", "--no-tools", "--tools=read,grep,glob", "--no-skills", "--no-context-files", "--no-extensions"],
};

/** The JSON-RPC 2.0 messages of the protocol this reads (https://agentclientprotocol.com). */
interface Incoming {
  id?: number | string;
  method?: string;
  result?: {
    protocolVersion?: number;
    sessionId?: string;
    modes?: { currentModeId?: string; availableModes?: Array<{ id?: string }> };
    configOptions?: Array<{ id?: string; category?: string; currentValue?: unknown; options?: ModeOption[] }>;
    stopReason?: string;
  };
  error?: { message?: string };
  params?: {
    update?: ToolCall & { sessionUpdate?: string; content?: { type?: string; text?: string } };
    toolCall?: ToolCall;
    options?: Array<{ optionId?: string; kind?: string }>;
  };
}

/** A value of a configuration option, or a group of them. */
interface ModeOption {
  value?: string;
  options?: ModeOption[];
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
 * into `agent.mode`. The first two hold back only an agent that asks before
 * it writes, so for one that does not the mode is what counts: the session
 * fails when the agent does not offer it.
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
      { cwd, log, env: agent.env?.() },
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
      const offers = (options: ModeOption[] = []): boolean => options.some((o) => o.value === agent.mode || offers(o.options));
      const option = started.configOptions?.find((o) => o.category === "mode" && offers(o.options));
      if (!agent.mode) {
        // An agent with no mode to be put into.
      } else if (started.modes?.availableModes?.some((mode) => mode.id === agent.mode)) {
        if (started.modes.currentModeId !== agent.mode) await call("session/set_mode", { sessionId, modeId: agent.mode });
      } else if (option?.id) {
        if (option.currentValue !== agent.mode) await call("session/set_config_option", { sessionId, configId: option.id, value: agent.mode });
      } else {
        throw new Error(`${name} failed: it has no mode "${agent.mode}", so the session could not be kept from changing the project`);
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
