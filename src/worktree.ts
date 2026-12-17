import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { stateDir } from "./paths.ts";
import { git, run } from "./proc.ts";

export class GitError extends Error {}

export function repoRoot(path: string): string {
  const r = git(resolve(path), ["rev-parse", "--show-toplevel"]);
  if (r.missing) throw new GitError("git is not installed or not on PATH");
  if (r.code !== 0) throw new GitError(`${resolve(path)} is not inside a git repository`);
  return resolve(r.stdout.trim());
}

export const repoName = (root: string): string => basename(root);
export const repoKey = (root: string): string =>
  `${repoName(root)}-${createHash("sha1").update(root).digest("hex").slice(0, 6)}`;

export const slugify = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30) || "task";

export function currentBranch(root: string): string {
  const r = git(root, ["symbolic-ref", "--short", "-q", "HEAD"]);
  return r.code === 0 ? r.stdout.trim() : "HEAD";
}

export function add(root: string, slug: string, base: string): { dir: string; branch: string } {
  const branch = `wta/${slug}`;
  const dir = join(stateDir(), "worktrees", repoKey(root), slug);
  mkdirSync(join(stateDir(), "worktrees", repoKey(root)), { recursive: true });
  const r = git(root, ["worktree", "add", "-b", branch, dir, base]);
  if (r.code !== 0) throw new GitError(`git worktree add failed: ${r.stderr.trim() || r.stdout.trim()}`);
  return { dir, branch };
}

export const isDirty = (dir: string): boolean => git(dir, ["status", "--porcelain"]).stdout.trim().length > 0;

export function remove(
  root: string,
  dir: string,
  branch: string,
  force: boolean,
  deleteBranch: boolean,
): void {
  const r = git(root, ["worktree", "remove", ...(force ? ["--force"] : []), dir]);
  if (r.code !== 0) throw new GitError(`git worktree remove failed: ${r.stderr.trim()}`);
  if (deleteBranch) git(root, ["branch", force ? "-D" : "-d", branch]);
}

/** Lines added and removed against HEAD (tracked files). */
export function diffStats(dir: string): { added: number; removed: number } {
  const r = git(dir, ["diff", "--numstat", "HEAD"]);
  let added = 0;
  let removed = 0;
  for (const line of r.stdout.split("\n")) {
    const [a, d] = line.split("\t");
    if (a && d && /^\d+$/.test(a) && /^\d+$/.test(d)) {
      added += Number(a);
      removed += Number(d);
    }
  }
  return { added, removed };
}

export const diffText = (dir: string): string => git(dir, ["diff", "HEAD"]).stdout;

export function commit(dir: string, message: string): { ok: boolean; output: string } {
  git(dir, ["add", "-A"]);
  const r = git(dir, ["commit", "-m", message]);
  return { ok: r.code === 0, output: (r.stdout + r.stderr).trim() };
}

export function push(dir: string, branch: string): { ok: boolean; output: string } {
  const r = git(dir, ["push", "-u", "origin", branch]);
  return { ok: r.code === 0, output: (r.stdout + r.stderr).trim() };
}

export function pr(dir: string): { ok: boolean; output: string } {
  const r = run("gh", ["pr", "create", "--fill"], { cwd: dir });
  return {
    ok: r.code === 0,
    output: r.missing ? "the GitHub CLI (gh) is not installed" : (r.stdout + r.stderr).trim(),
  };
}
