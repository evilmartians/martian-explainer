/**
 * How the user runs the skill in the agents that share one (`standalone/mex`),
 * by the name `--agent` takes. The text of that skill is the same for all of
 * them, so the CLI prints the commands of the agent it runs in.
 */
export const SHARED_SKILL_COMMANDS: Record<string, { review: string; customize: string }> = {
  pi: { review: "/skill:mex", customize: "/skill:mex customize" },
  opencode: { review: "/mex", customize: "/mex customize" },
  omp: { review: "/skill:mex", customize: "/skill:mex customize" },
};
