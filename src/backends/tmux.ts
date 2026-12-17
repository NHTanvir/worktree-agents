import { run } from "../proc.ts";

export const available = (): boolean => !run("tmux", ["-V"]).missing;

/** No shell: tmux runs the argv directly. PORT_BASE goes in through `env`. */
export function start(
  name: string,
  dir: string,
  argv: string[],
  env: Record<string, string>,
): { ok: boolean; error: string } {
  const pairs = Object.entries(env).map(([k, v]) => `${k}=${v}`);
  const cmd = pairs.length ? ["env", ...pairs, ...argv] : argv;
  const r = run("tmux", ["new-session", "-d", "-s", name, "-c", dir, ...cmd]);
  return { ok: r.code === 0, error: r.stderr.trim() };
}

export const alive = (name: string): boolean => run("tmux", ["has-session", "-t", name]).code === 0;
export const capture = (name: string): string =>
  run("tmux", ["capture-pane", "-p", "-t", name, "-S", "-40"]).stdout;
export const kill = (name: string): void => void run("tmux", ["kill-session", "-t", name]);

export function attachArgs(name: string): string[] {
  return process.env.TMUX ? ["switch-client", "-t", name] : ["attach-session", "-t", name];
}
