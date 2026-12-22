import { appendBreadcrumbs, breadcrumbsLocation } from "../hosts/local/store/breadcrumbs.ts";
import { type Alternative } from "../core/types.ts";
import { type BreadcrumbInput } from "../core/breadcrumbs.ts";

/**
 * Claude Code hooks of the mex-breadcrumbs plugin (plugins/breadcrumbs/hooks/hooks.json
 * runs `breadcrumbs hook` with the event as JSON on stdin). They load only in
 * projects that enabled the plugin:
 *
 * - SessionStart: tells the agent to log the decisions only it knows about
 *   with `breadcrumbs log`.
 * - SubagentStart: tells the same to a subagent started with the Agent tool,
 *   which never sees the SessionStart text. Its `cwd` is the subagent's own
 *   directory: the new worktree under `isolation: "worktree"`. Read-only
 *   agent types (READ_ONLY_AGENTS) are skipped.
 * - PostToolUse on AskUserQuestion and ExitPlanMode: logs the answers and the
 *   approved plan, with no help from the model.
 *
 * Outside git there is nowhere to log, and they do nothing. A hook must never
 * get in the agent's way: every failure is swallowed.
 */

export interface HookEvent {
  hook_event_name?: string;
  session_id?: string;
  cwd?: string;
  tool_name?: string;
  tool_input?: any;
  tool_response?: any;
  /** SubagentStart: "general-purpose", "Explore", a custom agent's name... */
  agent_type?: string;
}

/**
 * Built-in agent types that only read or answer: they make no implementation
 * decisions, and the instruction would only cost them context. Any other type,
 * custom agents included, gets it.
 */
export const READ_ONLY_AGENTS: readonly string[] = ["Explore", "Plan", "web-fetch", "claude-code-guide", "statusline-setup"];

/** What the hook prints on stdout, or null for nothing. */
export async function runHook(event: HookEvent, command: string): Promise<object | null> {
  const cwd = event.cwd || process.cwd();
  switch (event.hook_event_name) {
    case "SubagentStart":
      if (READ_ONLY_AGENTS.includes(event.agent_type ?? "")) return null;
    // falls through
    case "SessionStart":
      if (!(await breadcrumbsLocation(cwd))) return null;
      return { hookSpecificOutput: { hookEventName: event.hook_event_name, additionalContext: sessionContext(command) } };
    case "PostToolUse":
      await appendBreadcrumbs(cwd, breadcrumbsFromToolUse(event));
      return null;
    default:
      return null;
  }
}

/** The entries a finished tool call stands for: one per answered question, or the approved plan. */
export function breadcrumbsFromToolUse(event: HookEvent): BreadcrumbInput[] {
  const session = event.session_id || undefined;
  if (event.tool_name === "AskUserQuestion") {
    const questions: any[] = event.tool_response?.questions ?? event.tool_input?.questions ?? [];
    const answers: Record<string, string> = event.tool_response?.answers ?? event.tool_input?.answers ?? {};
    const annotations: Record<string, { notes?: string }> = event.tool_response?.annotations ?? event.tool_input?.annotations ?? {};
    return questions.flatMap((q): BreadcrumbInput[] => {
      const answer = answers[q?.question];
      if (typeof q?.question !== "string" || typeof answer !== "string" || !answer.trim()) return [];
      const options: { label: string; description?: string }[] = Array.isArray(q.options) ? q.options : [];
      const picked = (label: string) => answer === label || answer.split(", ").includes(label);
      const alternatives: Alternative[] = options
        .filter((o) => typeof o?.label === "string" && !picked(o.label))
        .map((o) => (o.description ? { option: o.label, note: o.description } : { option: o.label }));
      const chosen = options.filter((o) => picked(o.label) && o.description).map((o) => o.description);
      const notes = annotations[q.question]?.notes?.trim();
      return [{
        source: "asked",
        question: q.question,
        answer,
        ...(notes ? { reason: notes } : {}),
        ...(alternatives.length ? { alternatives } : {}),
        ...(chosen.length ? { details: chosen.join("\n\n") } : {}),
        ...(session ? { session } : {}),
      }];
    });
  }
  if (event.tool_name === "ExitPlanMode") {
    const plan = event.tool_input?.plan ?? event.tool_response?.plan;
    if (typeof plan !== "string" || !plan.trim()) return [];
    const title = plan.split("\n").map((l) => l.replace(/^#+\s*/, "").trim()).find(Boolean) ?? "An approved plan";
    return [{ source: "plan", question: "Which implementation plan was approved?", answer: title, details: plan.trim(), ...(session ? { session } : {}) }];
  }
  return [];
}

/** The instruction for a session and for a subagent alike. `command` is the path of the plugin's exe/breadcrumbs; it is shown double-quoted when it has whitespace. */
export function sessionContext(command: string): string {
  if (/\s/.test(command)) command = `"${command}"`;
  return `mex breadcrumbs: this project keeps a log of the decisions that steer an implementation, so the code review can check them. Whenever you settle an open question while working on the code (the user answered it in conversation or while planning, or you picked a default on your own: behaviour in an edge case, naming, a data shape, a library, error handling, what is in or out of scope), log it right away:

${command} log <<'EOF'
{"source": "default", "question": "...", "answer": "...", "reason": "...", "alternatives": [{"option": "...", "note": "why not"}], "files": ["src/..."]}
EOF

- "source": "discussed" when the user decided in conversation, "default" when you decided. Answers picked in AskUserQuestion and approved plans are logged automatically; do not log them again.
- Log decisions a reviewer could reasonably disagree with, not the ones the code or the request forced. One decision per entry; phrase the question so it reads on its own, without this conversation.
- "reason", "alternatives" and "files" are optional, but they are what makes an entry reviewable. A JSON array logs several entries at once.
- Log as you go, not at the end of the task; a decision you revise gets a new entry. Keep the quoted delimiter so the shell leaves the JSON alone.
- An entry goes to the log of the branch checked out in your working directory at that moment. If the work gets its own branch, switch to it before you log the first decision.`;
}
