import { existsSync, readFileSync } from "node:fs";
import { configFile } from "./paths.ts";

export interface Keys {
  up: string;
  down: string;
  attach: string;
  diff: string;
  path: string;
  remove: string;
  quit: string;
}

export interface Config {
  backend: "tmux" | "tab" | "none" | "auto";
  tab: { open_cmd: string };
  keys: Keys;
}

export const DEFAULT_KEYS: Keys = {
  up: "k",
  down: "j",
  attach: "\r",
  diff: "d",
  path: "y",
  remove: "x",
  quit: "q",
};

/** Tab openers; `{dir}` and `{cmd}` become separate argv entries, so there is no shell quoting. */
export const TAB_TEMPLATES: Record<string, string> = {
  wt: "wt.exe -w 0 nt -d {dir} {cmd}",
  wezterm: "wezterm cli spawn --cwd {dir} -- {cmd}",
  kitty: "kitty @ launch --type=tab --cwd {dir} {cmd}",
};

export function loadConfig(file = configFile()): Config {
  const base: Config = { backend: "auto", tab: { open_cmd: "" }, keys: { ...DEFAULT_KEYS } };
  if (!existsSync(file)) return base;
  let raw: Partial<Config> & { keys?: Partial<Keys> };
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${file} is not valid JSON (${(error as Error).message})`);
  }
  if (raw.backend) base.backend = raw.backend;
  if (raw.tab?.open_cmd) base.tab.open_cmd = TAB_TEMPLATES[raw.tab.open_cmd] ?? raw.tab.open_cmd;
  for (const [k, v] of Object.entries(raw.keys ?? {}))
    if (k in base.keys && typeof v === "string" && v.length === 1)
      (base.keys as unknown as Record<string, string>)[k] = v;
  return base;
}
