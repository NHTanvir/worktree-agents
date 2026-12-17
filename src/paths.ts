import { homedir } from "node:os";
import { join } from "node:path";

export function stateDir(): string {
  if (process.env.WTA_STATE) return process.env.WTA_STATE;
  if (process.platform === "win32")
    return join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "worktree-agents");
  return join(process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state"), "worktree-agents");
}

export const configFile = (): string =>
  process.env.WTA_CONFIG ??
  join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "worktree-agents", "config.json");
export const claudeDir = (): string => process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude");
export const codexDir = (): string => join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "sessions");
