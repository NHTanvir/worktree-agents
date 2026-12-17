import { closeSync, existsSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { claudeDir, codexDir } from "./paths.ts";

export interface Found {
  agent: "claude" | "codex";
  file: string;
  mtimeMs: number;
}

const dirSlug = (cwd: string): string => cwd.replace(/[^A-Za-z0-9]/g, "-");

/** The newest Claude Code transcript for a worktree folder. */
export function claudeFor(cwd: string, root = claudeDir()): Found | null {
  const dir = join(root, "projects", dirSlug(cwd));
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir)
    .filter((n) => n.endsWith(".jsonl"))
    .map((n) => ({ file: join(dir, n), mtimeMs: statSync(join(dir, n)).mtimeMs }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  return files[0] ? { agent: "claude", ...files[0] } : null;
}

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/^rollout-.*\.jsonl$/.test(n)) out.push(p);
  }
  return out;
}

function firstCwd(file: string): string {
  const buf = Buffer.alloc(16384);
  const fd = openSync(file, "r");
  try {
    const n = readSync(fd, buf, 0, buf.length, 0);
    const line = buf.toString("utf8", 0, n).split("\n")[0] ?? "";
    return String((JSON.parse(line) as { payload?: { cwd?: string } }).payload?.cwd ?? "");
  } catch {
    return "";
  } finally {
    closeSync(fd);
  }
}

/** The newest Codex rollout whose session started in the worktree folder. */
export function codexFor(cwd: string, root = codexDir()): Found | null {
  const files = walk(root)
    .map((file) => ({ file, mtimeMs: statSync(file).mtimeMs }))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const f of files.slice(0, 60)) if (firstCwd(f.file) === cwd) return { agent: "codex", ...f };
  return null;
}

export const transcriptFor = (agent: string, cwd: string): Found | null =>
  agent === "claude" ? claudeFor(cwd) : agent === "codex" ? codexFor(cwd) : (claudeFor(cwd) ?? codexFor(cwd));

/** The last complete JSON records of a file (reads only the tail). */
export function lastRecords(file: string, n = 6): Record<string, unknown>[] {
  const size = statSync(file).size;
  const len = Math.min(size, 65536);
  const buf = Buffer.alloc(len);
  const fd = openSync(file, "r");
  try {
    readSync(fd, buf, 0, len, size - len);
  } finally {
    closeSync(fd);
  }
  const lines = buf.toString("utf8").split("\n").filter(Boolean);
  if (size > len) lines.shift();
  const out: Record<string, unknown>[] = [];
  for (const l of lines.slice(-n * 3)) {
    try {
      out.push(JSON.parse(l) as Record<string, unknown>);
    } catch {
      // a half-written last line is ignored
    }
  }
  return out.slice(-n);
}
