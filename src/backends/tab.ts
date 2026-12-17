import { quotePosix, quoteWin, splitArgs } from "../proc.ts";

/** A one-line command to run the agent by hand: cd, env, argv, quoted for the target shell. */
export function printCommand(
  dir: string,
  argv: string[],
  env: Record<string, string>,
  platform: NodeJS.Platform = process.platform,
): string {
  if (platform === "win32") {
    const sets = Object.entries(env)
      .map(([k, v]) => `set "${k}=${v}"&& `)
      .join("");
    return `cd /d ${quoteWin(dir)} && ${sets}${argv.map(quoteWin).join(" ")}`;
  }
  const sets = Object.entries(env)
    .map(([k, v]) => `${k}=${quotePosix(v)} `)
    .join("");
  return `cd ${quotePosix(dir)} && ${sets}${argv.map(quotePosix).join(" ")}`;
}

/**
 * Template -> argv for the terminal's "new tab" command. `{dir}` is one argument; `{cmd}` is spliced in as the agent's own
 * argv (wrapped in `env` or `cmd /c set` when there are variables to pass), so nothing needs shell quoting.
 */
export function tabArgv(
  template: string,
  dir: string,
  argv: string[],
  env: Record<string, string>,
  platform: NodeJS.Platform = process.platform,
): string[] {
  let inner = argv;
  const entries = Object.entries(env);
  if (entries.length)
    inner =
      platform === "win32"
        ? [
            "cmd",
            "/c",
            `${entries.map(([k, v]) => `set "${k}=${v}"&& `).join("")}${argv.map(quoteWin).join(" ")}`,
          ]
        : ["env", ...entries.map(([k, v]) => `${k}=${v}`), ...argv];
  const out: string[] = [];
  for (const part of splitArgs(template)) {
    if (part === "{cmd}") out.push(...inner);
    else out.push(part.split("{dir}").join(dir));
  }
  return out;
}
