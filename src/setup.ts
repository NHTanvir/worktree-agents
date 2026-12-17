import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { stateDir } from "./paths.ts";

export interface SetupConfig {
  copy: string[];
  setup: string[];
  ports: number;
  base: string | null;
}

export class SetupError extends Error {}

const DEFAULT: SetupConfig = { copy: [], setup: [], ports: 10, base: null };

/** The flat TOML subset: `key = "string" | integer | ["a", "b"]`, `#` comments, arrays may span lines. */
export function parseConfig(text: string): SetupConfig {
  const out: SetupConfig = { ...DEFAULT, copy: [], setup: [] };
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = (lines[i] as string).replace(/^\s+/, "");
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) throw new SetupError(`line ${i + 1}: expected key = value`);
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (value.startsWith("["))
      while (!stripComment(value).trimEnd().endsWith("]") && i + 1 < lines.length)
        value += ` ${(lines[++i] as string).trim()}`;
    value = stripComment(value).trim();
    line = value;
    if (key === "copy" || key === "setup") out[key] = strings(value, i + 1);
    else if (key === "ports") {
      if (!/^\d+$/.test(value) || Number(value) < 1)
        throw new SetupError(`line ${i + 1}: ports must be a positive integer`);
      out.ports = Number(value);
    } else if (key === "base") out.base = strings(`[${value}]`, i + 1)[0] ?? null;
    else throw new SetupError(`line ${i + 1}: unknown key "${key}" (copy, setup, ports, base)`);
  }
  return out;
}

function stripComment(s: string): string {
  let q: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    if (q) {
      if (c === q) q = null;
    } else if (c === '"' || c === "'") q = c;
    else if (c === "#") return s.slice(0, i);
  }
  return s;
}

function strings(v: string, line: number): string[] {
  const inner = v.startsWith("[") ? v.slice(1, v.lastIndexOf("]")) : v;
  const out: string[] = [];
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'/g;
  let m: RegExpExecArray | null = re.exec(inner);
  while (m) {
    out.push(m[1] !== undefined ? m[1].replace(/\\(["\\])/g, "$1") : (m[2] as string));
    m = re.exec(inner);
  }
  if (out.length === 0 && inner.trim()) throw new SetupError(`line ${line}: expected quoted strings`);
  return out;
}

export function loadConfig(repo: string): { config: SetupConfig; hash: string | null } {
  const file = join(repo, ".worktree-agents.toml");
  if (!existsSync(file)) return { config: { ...DEFAULT, copy: [], setup: [] }, hash: null };
  const text = readFileSync(file, "utf8");
  return { config: parseConfig(text), hash: createHash("sha256").update(text).digest("hex") };
}

const trustFile = (): string => join(stateDir(), "trusted.json");

export function isTrusted(repo: string, hash: string): boolean {
  try {
    return ((JSON.parse(readFileSync(trustFile(), "utf8")) as Record<string, string[]>)[repo] ?? []).includes(
      hash,
    );
  } catch {
    return false;
  }
}

export function trust(repo: string, hash: string): void {
  let all: Record<string, string[]> = {};
  try {
    all = JSON.parse(readFileSync(trustFile(), "utf8")) as Record<string, string[]>;
  } catch {
    all = {};
  }
  all[repo] = [...new Set([...(all[repo] ?? []), hash])];
  mkdirSync(dirname(trustFile()), { recursive: true });
  writeFileSync(trustFile(), `${JSON.stringify(all, null, 2)}\n`);
}

/** Copy the listed files into the worktree; only relative paths that stay inside the repo are allowed. */
export function copyFiles(repo: string, dir: string, files: string[]): string[] {
  const copied: string[] = [];
  for (const f of files) {
    const n = normalize(f);
    if (isAbsolute(n) || n.startsWith(".."))
      throw new SetupError(`copy path "${f}" must be relative and inside the repo`);
    const from = join(repo, n);
    if (!existsSync(from)) continue;
    mkdirSync(dirname(join(dir, n)), { recursive: true });
    copyFileSync(from, join(dir, n));
    copied.push(n);
  }
  return copied;
}

/** Setup commands run in order through the platform shell (they are your own repo's config); the first failure stops the run. */
export function runSetup(dir: string, commands: string[], env: Record<string, string>): void {
  for (const c of commands) {
    const [file, args] = process.platform === "win32" ? ["cmd", ["/d", "/s", "/c", c]] : ["sh", ["-c", c]];
    const r = spawnSync(file as string, args as string[], {
      cwd: dir,
      env: { ...process.env, ...env },
      stdio: "inherit",
    });
    if (r.status !== 0) throw new SetupError(`setup command failed (exit ${r.status ?? "?"}): ${c}`);
  }
}

/** The lowest free block start: PORT_BASE is unique among live sessions and freed when one is removed. */
export function allocatePort(
  used: number[],
  size: number,
  start = Number(process.env.WTA_PORT_START ?? 20000),
): number {
  for (let k = 0; ; k++) {
    const p = start + k * size;
    if (!used.some((u) => Math.abs(u - p) < size)) return p;
  }
}
