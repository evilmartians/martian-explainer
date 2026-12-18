# What both a recording and a run execute in. Playwright's image brings Node
# and Chromium, so the agent can open the app and take screenshots.
FROM mcr.microsoft.com/playwright:v1.64.1-noble

ARG CLAUDE_CODE_VERSION=2.1.348
RUN apt-get update && apt-get install -y --no-install-recommends git jq procps curl && rm -rf /var/lib/apt/lists/* \
  && npm install -g @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} playwright@1.64.1

# The path is part of every snapshot: the recorded session refers to files by it.
# .mex/reviews is made here so that it belongs to the user when a run mounts the results on it.
RUN mkdir -p /work/app/.mex/reviews /eval && chown -R pwuser:pwuser /work /eval
COPY --chmod=755 container/ /eval/bin/

USER pwuser
# TINI_KILL_PROCESS_GROUP: Ctrl+C reaches what the script is waiting for, not just the script.
ENV DISABLE_AUTOUPDATER=1 NODE_PATH=/usr/lib/node_modules TINI_KILL_PROCESS_GROUP=1
WORKDIR /work/app
RUN git config --global user.name "Eval" && git config --global user.email "eval@example.com" && git config --global init.defaultBranch main
