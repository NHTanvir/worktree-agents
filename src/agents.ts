import { splitArgs } from "./proc.ts";

export const KNOWN = ["claude", "codex", "gemini"] as const;

/** The argv that starts an agent with an initial prompt. A custom agent is a command line (split, never shelled). */
export function launchArgv(agent: string, prompt: string): string[] {
  if (agent === "claude") return prompt ? ["claude", prompt] : ["claude"];
  if (agent === "codex") return prompt ? ["codex", prompt] : ["codex"];
  if (agent === "gemini") return prompt ? ["gemini", "--prompt-interactive", prompt] : ["gemini"];
  const argv = splitArgs(agent);
  if (argv.length === 0) throw new Error("--agent is empty");
  return prompt ? [...argv, prompt] : argv;
}
