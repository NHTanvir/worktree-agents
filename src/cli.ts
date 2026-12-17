import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { launchArgv } from "./agents.ts";
import * as tab from "./backends/tab.ts";
import * as tmux from "./backends/tmux.ts";
import { type Config, loadConfig } from "./config.ts";
import { run } from "./proc.ts";
import { find, read, type Session, update } from "./registry.ts";
import {
  allocatePort,
  copyFiles,
  isTrusted,
  loadConfig as loadRepoConfig,
  runSetup,
  SetupError,
  trust,
} from "./setup.ts";
import { type State, stateOf } from "./state.ts";
import * as wt from "./worktree.ts";

export interface Io {
  out(text: string): void;
  err(text: string): void;
  cwd: string;
  isTTY: boolean;
}

class Refused extends Error {}
class Usage extends Error {}
class Missing extends Error {}

const OPTIONS = {
  repo: { type: "string" },
  agent: { type: "string" },
  name: { type: "string" },
  backend: { type: "string" },
  base: { type: "string" },
  "no-start": { type: "boolean" },
  "trust-setup": { type: "boolean" },
  json: { type: "boolean" },
  force: { type: "boolean" },
  branch: { type: "boolean" },
  message: { type: "string", short: "m" },
  help: { type: "boolean", short: "h" },
} as const;

export const COMMANDS: [string, string][] = [
  [
    "new [--repo P] [--agent A] [--name N] [--base B] [PROMPT...]",
    "Create a worktree + branch wta/<slug>, run setup, start the agent",
  ],
  ["list [--json]", "All sessions across repos, with state and diff size"],
  ["attach REF", "Attach to the agent (tmux), or print the command to run it"],
  ["diff REF", "git diff HEAD of the worktree"],
  ["commit REF -m MSG / push REF / pr REF", "Commit everything, push the branch, open a PR with gh"],
  ["path REF", "Print the worktree folder"],
  ["rm REF [--force] [--branch]", "Remove the worktree (refuses a dirty one without --force)"],
  ["(no command, in a terminal)", "Open the TUI"],
];

export const help = (): string =>
  [
    "Usage: wta <command>",
    "",
    ...COMMANDS.map(([u, d]) => `  ${u.padEnd(62)} ${d}`),
    "",
    '--agent: claude | codex | gemini | any command line (e.g. "sleep 600"). Exit codes: 0 ok, 1 refused, 2 usage, 3 missing tool.',
  ].join("\n");

export function backendFor(cfg: Config, requested?: string): "tmux" | "tab" | "none" {
  const b = (requested ?? cfg.backend) as Config["backend"];
  if (b === "tmux") {
    if (!tmux.available()) throw new Missing("tmux is not installed; use --backend tab or --backend none");
    return "tmux";
  }
  if (b === "tab" || b === "none") return b;
  if (process.platform !== "win32" && tmux.available()) return "tmux";
  return cfg.tab.open_cmd ? "tab" : "none";
}

const sessionName = (s: Session): string => `wta-${s.id}`;
const env = (s: Session): Record<string, string> => ({ PORT_BASE: String(s.port_base) });

export function describe(s: Session): {
  id: string;
  repo: string;
  branch: string;
  agent: string;
  backend: string;
  state: State | "setup-failed";
  port_base: number;
  added: number;
  removed: number;
  created_at: string;
} {
  const alive = s.backend === "tmux" ? tmux.alive(sessionName(s)) : null;
  const stats = wt.diffStats(s.dir);
  return {
    id: s.id,
    repo: s.repo,
    branch: s.branch,
    agent: s.agent,
    backend: s.backend,
    state: s.status === "setup-failed" ? "setup-failed" : stateOf(s.agent, s.dir, alive),
    port_base: s.port_base,
    ...stats,
    created_at: s.created_at,
  };
}

function need(ref: string | undefined): Session {
  if (!ref) throw new Usage("a session id or slug is required (see: wta list)");
  const s = find(read(), ref);
  if (!s) throw new Refused(`no session matches "${ref}"`);
  return s;
}

export async function main(argv: string[], io: Io, tui?: () => Promise<number>): Promise<number> {
  let parsed: ReturnType<typeof parseArgs<{ options: typeof OPTIONS; allowPositionals: true }>>;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    io.err(`error: ${(error as Error).message}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  if (values.help) {
    io.out(help());
    return 0;
  }
  try {
    const cfg = loadConfig();
    if (command === undefined) {
      if (io.isTTY && tui) return await tui();
      io.out(help());
      return io.isTTY ? 0 : 2;
    }
    if (command === "new") return create(rest.join(" ").trim(), values, cfg, io);
    if (command === "list") {
      const rows = read()
        .map(describe)
        .sort((a, b) => a.repo.localeCompare(b.repo) || a.created_at.localeCompare(b.created_at));
      if (values.json) io.out(JSON.stringify(rows, null, 2));
      else if (rows.length === 0) io.out('no sessions. Start one: wta new --agent claude "your task"');
      else {
        let last = "";
        for (const r of rows) {
          if (r.repo !== last) io.out(`\n${r.repo}`);
          last = r.repo;
          io.out(
            `  ${r.id}  ${r.branch.padEnd(26)} ${r.agent.padEnd(8)} ${r.state.padEnd(12)} +${r.added} -${r.removed}  PORT_BASE=${r.port_base}`,
          );
        }
      }
      return 0;
    }
    const s = need(rest[0]);
    if (command === "path") io.out(s.dir);
    else if (command === "diff") io.out(wt.diffText(s.dir));
    else if (command === "attach") {
      if (s.backend === "tmux") {
        if (!tmux.alive(sessionName(s)))
          throw new Refused(
            "the tmux session has ended; restart the agent with: " +
              tab.printCommand(s.dir, launchArgv(s.agent, ""), env(s)),
          );
        spawnSync("tmux", tmux.attachArgs(sessionName(s)), { stdio: "inherit" });
      } else io.out(tab.printCommand(s.dir, launchArgv(s.agent, s.prompt), env(s)));
    } else if (command === "commit") {
      const r = wt.commit(s.dir, values.message ?? `wta: ${s.slug}`);
      io.out(r.output);
      return r.ok ? 0 : 1;
    } else if (command === "push" || command === "pr") {
      const r = command === "push" ? wt.push(s.dir, s.branch) : wt.pr(s.dir);
      io.out(r.output);
      return r.ok ? 0 : 1;
    } else if (command === "rm") {
      if (!values.force && wt.isDirty(s.dir))
        throw new Refused(`${s.dir} has uncommitted changes; commit them or use --force`);
      if (s.backend === "tmux") tmux.kill(sessionName(s));
      wt.remove(s.repo, s.dir, s.branch, values.force ?? false, values.branch ?? false);
      update((all) => {
        const i = all.findIndex((x) => x.id === s.id);
        if (i !== -1) all.splice(i, 1);
      });
      io.out(`removed ${s.id} (${s.branch}); PORT_BASE ${s.port_base} is free again`);
    } else throw new Usage(`unknown command "${command}". Run wta --help`);
    return 0;
  } catch (error) {
    const msg = (error as Error).message;
    io.err(`error: ${msg}`);
    return error instanceof Refused || error instanceof SetupError
      ? 1
      : error instanceof Missing || error instanceof wt.GitError
        ? 3
        : 2;
  }
}

function create(prompt: string, values: Record<string, unknown>, cfg: Config, io: Io): number {
  const root = wt.repoRoot(String(values.repo ?? io.cwd));
  const { config, hash } = loadRepoConfig(root);
  if (config.setup.length > 0 && hash && !isTrusted(root, hash)) {
    if (!values["trust-setup"]) {
      io.err(
        `error: ${root}/.worktree-agents.toml wants to run:\n${config.setup.map((c) => `  ${c}`).join("\n")}\nReview it, then re-run with --trust-setup.`,
      );
      return 1;
    }
    trust(root, hash);
  }
  const agent = String(values.agent ?? "claude");
  const argv = launchArgv(agent, prompt);
  const backend = backendFor(cfg, values.backend as string | undefined);
  const base = String(values.base ?? config.base ?? wt.currentBranch(root));
  const id = randomBytes(3).toString("hex");
  const wanted = wt.slugify(String(values.name ?? (prompt || agent)));
  const rec = update((all) => {
    let slug = wanted;
    for (
      let n = 2;
      all.some((s) => s.repo === root && s.slug === slug) ||
      run("git", ["-C", root, "show-ref", "--verify", "--quiet", `refs/heads/wta/${slug}`]).code === 0;
      n++
    )
      slug = `${wanted}-${n}`;
    const s: Session = {
      id,
      repo: root,
      repoName: wt.repoName(root),
      slug,
      branch: `wta/${slug}`,
      dir: "",
      agent,
      backend,
      prompt,
      port_base: allocatePort(
        all.map((x) => x.port_base),
        config.ports,
      ),
      status: "ready",
      created_at: new Date().toISOString(),
    };
    all.push(s);
    return s;
  });
  const drop = (): void => update((all) => void all.splice(0, all.length, ...all.filter((s) => s.id !== id)));
  try {
    const made = wt.add(root, rec.slug, base);
    rec.dir = made.dir;
    update((all) => {
      const s = all.find((x) => x.id === id);
      if (s) s.dir = made.dir;
    });
  } catch (error) {
    drop();
    throw error;
  }
  try {
    copyFiles(root, rec.dir, config.copy);
    runSetup(rec.dir, config.setup, env(rec));
  } catch (error) {
    update((all) => {
      const s = all.find((x) => x.id === id);
      if (s) {
        s.status = "setup-failed";
        s.setup_error = (error as Error).message;
      }
    });
    io.err(`error: ${(error as Error).message}\nThe worktree was kept for inspection: ${rec.dir}`);
    return 1;
  }
  let note = "";
  if (!values["no-start"]) {
    if (backend === "tmux") {
      const r = tmux.start(sessionName(rec), rec.dir, argv, env(rec));
      if (!r.ok) throw new Refused(`tmux could not start the agent: ${r.error}`);
      note = `attach with: wta attach ${rec.id}`;
    } else if (backend === "tab" && cfg.tab.open_cmd) {
      const a = tab.tabArgv(cfg.tab.open_cmd, rec.dir, argv, env(rec));
      spawn(a[0] as string, a.slice(1), { stdio: "ignore", detached: true })
        .on("error", () => undefined)
        .unref();
      note = "opened in a new tab";
    } else note = `run it: ${tab.printCommand(rec.dir, argv, env(rec))}`;
  }
  if (values.json)
    io.out(
      JSON.stringify(
        {
          id: rec.id,
          repo: root,
          branch: rec.branch,
          dir: rec.dir,
          agent,
          backend,
          port_base: rec.port_base,
        },
        null,
        2,
      ),
    );
  else io.out(`${rec.id}  ${rec.branch}  ${rec.dir}  PORT_BASE=${rec.port_base}${note ? `\n${note}` : ""}`);
  return 0;
}
