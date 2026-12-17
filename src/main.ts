import { main } from "./cli.ts";
import { runTui } from "./tui.ts";

process.exitCode = await main(
  process.argv.slice(2),
  {
    out: (t) => process.stdout.write(`${t}\n`),
    err: (t) => process.stderr.write(`${t}\n`),
    cwd: process.cwd(),
    isTTY: Boolean(process.stdout.isTTY && process.stdin.isTTY),
  },
  runTui,
);
