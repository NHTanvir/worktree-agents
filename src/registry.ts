import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { stateDir } from "./paths.ts";

export interface Session {
  id: string;
  repo: string;
  repoName: string;
  slug: string;
  branch: string;
  dir: string;
  agent: string;
  backend: "tmux" | "tab" | "none";
  prompt: string;
  port_base: number;
  status: "ready" | "setup-failed";
  setup_error?: string;
  created_at: string;
}

const file = (): string => join(stateDir(), "sessions.json");
const lock = (): string => join(stateDir(), "sessions.lock");

export function read(): Session[] {
  try {
    return (JSON.parse(readFileSync(file(), "utf8")) as { sessions: Session[] }).sessions;
  } catch {
    return [];
  }
}

const sleep = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

/** Read-modify-write under a lock file, so two `wta new` at once never lose a session. */
export function update<T>(fn: (sessions: Session[]) => T): T {
  mkdirSync(dirname(lock()), { recursive: true });
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      closeSync(openSync(lock(), "wx"));
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      try {
        if (Date.now() - statSync(lock()).mtimeMs > 30_000) rmSync(lock(), { force: true });
      } catch {
        // the lock vanished: retry
      }
      if (Date.now() > deadline) throw new Error("registry is locked by another wta process");
      sleep(25);
    }
  }
  try {
    const sessions = read();
    const result = fn(sessions);
    const tmp = `${file()}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ sessions }, null, 2)}\n`);
    renameSync(tmp, file());
    return result;
  } finally {
    rmSync(lock(), { force: true });
  }
}

export function find(sessions: Session[], ref: string): Session | undefined {
  const exact = sessions.find((s) => s.id === ref || s.slug === ref);
  if (exact) return exact;
  const hits = sessions.filter((s) => s.id.startsWith(ref) || s.slug.startsWith(ref));
  return hits.length === 1 ? hits[0] : undefined;
}

export const registryExists = (): boolean => existsSync(file());
