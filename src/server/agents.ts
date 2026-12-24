import { OMP, OPENCODE, openAcp } from "./acpSession.ts";
import { openClaude } from "./claudeSession.ts";
import { openCodex } from "./codexSession.ts";
import { openPi } from "./piSession.ts";
import type { OpenSession } from "./session.ts";

/** The agents whose headless session can answer comments, by the name `mex serve --agent` takes. */
export const AGENTS: Record<string, OpenSession> = {
  claude: openClaude,
  codex: openCodex,
  pi: openPi,
  // Over the Agent Client Protocol.
  opencode: openAcp(OPENCODE),
  omp: openAcp(OMP),
};
