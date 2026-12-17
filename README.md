# worktree-agents: run many Claude Code, Codex and Gemini CLI agents in parallel git worktrees

```
wta new --agent claude "fix the flaky parser test"         # worktree + branch wta/fix-the-flaky-parser-test, setup, agent in tmux
wta new --repo ../api --agent codex --name tests "write tests for parser.ts"
wta list                                                   # all repos in one list; --json for scripts and other agents
wta attach <id>   wta diff <id>   wta commit <id> -m "msg"   wta push <id>   wta pr <id>
wta rm <id>                                                # refuses a dirty worktree without --force
wta                                                        # the TUI: list, preview, Enter to attach
```

- **Setup hook** in `.worktree-agents.toml` (flat TOML subset): `copy = [".env", ".env.local"]`, `setup = ["npm ci"]`, `ports = 10`, `base = "main"`. Every session gets a unique `PORT_BASE` (a block of `ports` numbers, from 20000), exported to setup and the agent, and freed on `rm`. A failed setup marks the session `setup-failed` and keeps the worktree. Because setup commands come from the repo, they run only after you review them and pass `--trust-setup` (remembered per file hash).
- **Many repos, one list.** `--repo` takes any repo; worktrees live outside the repo in `<state>/worktrees/<repo>-<hash>/<slug>` (`$XDG_STATE_HOME/worktree-agents`, `%LOCALAPPDATA%\worktree-agents`).
- **CLI first.** Every command works without a TUI and `list --json` is `[{id, repo, branch, agent, backend, state, port_base, added, removed, created_at}]`, so a lead agent can start workers itself. Prompts are passed as argv, never through a shell.
- **No PTY layer.** Backend `tmux` (Linux, macOS, WSL), or `tab`: `~/.config/worktree-agents/config.json` `{ "backend": "tab", "tab": { "open_cmd": "wt" } }` with `wt`, `wezterm`, `kitty` shortcuts or your own template using `{dir}` and `{cmd}`; with neither it prints the command to run. State (`working` / `waiting` / `exited`) comes from the agent's transcript and, for tmux, whether the session is alive.
- Never answers agent prompts, never merges, no containers, no web UI.

Exit codes: 0 ok, 1 refused (dirty worktree, setup failed, untrusted setup), 2 usage, 3 missing tool (git, tmux).

## Limits

- Not yet exercised against a real tmux session or any agent in this build; the git, registry, setup and quoting code is the part covered by the planned tests.
- The tab templates for Windows Terminal, WezTerm and kitty follow their documented flags and are unverified here; Gemini CLI is started with `--prompt-interactive`.
- `working`/`waiting` is inferred from the transcript's last records and age, so it can be wrong for a few seconds.

MIT licensed.
