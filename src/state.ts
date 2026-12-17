import { statSync } from "node:fs";
import { lastRecords, transcriptFor } from "./transcripts.ts";

export type State = "working" | "waiting" | "exited" | "unknown";

type Obj = Record<string, unknown>;
const o = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});

/** working: the agent is mid-turn. waiting: it ended its turn and awaits you. */
export function fromRecords(agent: "claude" | "codex", records: Obj[], ageMs: number): "working" | "waiting" {
  if (ageMs < 4000) return "working";
  const meaningful = records.filter((r) =>
    agent === "claude"
      ? r.type === "user" || r.type === "assistant"
      : r.type === "event_msg" || r.type === "response_item",
  );
  const last = meaningful[meaningful.length - 1];
  if (!last) return "waiting";
  if (agent === "claude") {
    if (last.type === "assistant") {
      const content = Array.isArray(o(last.message).content) ? (o(last.message).content as Obj[]) : [];
      return content.some((b) => b.type === "tool_use") && ageMs < 120_000 ? "working" : "waiting";
    }
    return ageMs < 120_000 ? "working" : "waiting";
  }
  const p = o(last.payload);
  if (
    last.type === "event_msg" &&
    (p.type === "task_complete" || p.type === "agent_message" || p.type === "turn_aborted")
  )
    return "waiting";
  return ageMs < 120_000 ? "working" : "waiting";
}

export function stateOf(agent: string, dir: string, processAlive: boolean | null, now = Date.now()): State {
  if (processAlive === false) return "exited";
  const t = transcriptFor(agent, dir);
  if (!t) return processAlive ? "working" : "unknown";
  return fromRecords(t.agent, lastRecords(t.file), now - statSync(t.file).mtimeMs);
}
