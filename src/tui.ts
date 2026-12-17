import { spawnSync } from "node:child_process";
import * as tmux from "./backends/tmux.ts";
import { describe } from "./cli.ts";
import { loadConfig } from "./config.ts";
import { read, type Session, update } from "./registry.ts";
import * as wt from "./worktree.ts";

const CLEAR = "\u001b[2J\u001b[H";

function preview(s: Session): string {
  if (s.backend === "tmux" && tmux.alive(`wta-${s.id}`))
    return tmux
      .capture(`wta-${s.id}`)
      .split("\n")
      .filter((l) => l.trim())
      .slice(-8)
      .join("\n");
  return `(no live pane)  ${s.dir}`;
}

/** A small raw-mode list: ↑/↓ or the configured keys, Enter attach, d diff, y path, x remove, q quit. */
export async function runTui(): Promise<number> {
  const keys = loadConfig().keys;
  let sel = 0;
  let status = "";
  let confirming = false;
  const stdin = process.stdin;
  const draw = (): void => {
    const all = read();
    sel = Math.max(0, Math.min(sel, all.length - 1));
    const rows = all.map((s, i) => {
      const d = describe(s);
      return `${i === sel ? "›" : " "} ${s.id}  ${s.repoName.padEnd(16)} ${s.branch.padEnd(24)} ${s.agent.padEnd(8)} ${String(d.state).padEnd(12)} +${d.added} -${d.removed}`;
    });
    const sel0 = all[sel];
    process.stdout.write(
      `${CLEAR}worktree-agents  (${keys.up}/${keys.down} move · Enter attach · ${keys.diff} diff · ${keys.path} path · ${keys.remove} remove · ${keys.quit} quit)\n\n${rows.join("\n") || "no sessions"}\n\n${sel0 ? preview(sel0) : ""}\n\n${confirming ? "Remove this worktree? y/N" : status}\n`,
    );
  };
  const leave = (fn: () => void): void => {
    stdin.setRawMode(false);
    process.stdout.write(CLEAR);
    fn();
    stdin.setRawMode(true);
  };
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  draw();
  const timer = setInterval(draw, 2000);
  return await new Promise<number>((done) => {
    stdin.on("data", (k: string) => {
      const s = read()[sel];
      if (confirming) {
        confirming = false;
        if (k.toLowerCase() === "y" && s) {
          try {
            if (wt.isDirty(s.dir)) status = "refused: uncommitted changes (use: wta rm --force)";
            else {
              if (s.backend === "tmux") tmux.kill(`wta-${s.id}`);
              wt.remove(s.repo, s.dir, s.branch, false, false);
              update((all) => void all.splice(0, all.length, ...all.filter((x) => x.id !== s.id)));
              status = `removed ${s.id}`;
            }
          } catch (error) {
            status = (error as Error).message;
          }
        }
      } else if (k === keys.quit || k === "\u0003") {
        clearInterval(timer);
        stdin.setRawMode(false);
        stdin.pause();
        process.stdout.write(CLEAR);
        done(0);
        return;
      } else if (k === keys.down || k === "\u001b[B") sel++;
      else if (k === keys.up || k === "\u001b[A") sel--;
      else if (s && k === keys.attach && s.backend === "tmux")
        leave(() => void spawnSync("tmux", tmux.attachArgs(`wta-${s.id}`), { stdio: "inherit" }));
      else if (s && k === keys.diff)
        leave(() => void spawnSync("git", ["-C", s.dir, "diff", "HEAD"], { stdio: "inherit" }));
      else if (s && k === keys.path) {
        process.stdout.write(`\u001b]52;c;${Buffer.from(s.dir).toString("base64")}\u0007`);
        status = `path: ${s.dir}`;
      } else if (s && k === keys.remove) confirming = true;
      draw();
    });
  });
}
