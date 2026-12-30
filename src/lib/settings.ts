/**
 * Local settings store.
 *
 * The OpenAI API key lives in a 0600 file in the user's home directory and never
 * leaves this machine except in requests to OpenAI. It is deliberately not kept
 * in localStorage: the Electron shell picks a free port at launch, so the page
 * origin changes between runs and browser storage would be lost.
 */

import fs from "fs";
import path from "path";
import os from "os";

const CONFIG_DIR = path.join(os.homedir(), ".ytgrabber");
const CONFIG_FILE = path.join(CONFIG_DIR, "config.json");

interface Config {
  openaiApiKey?: string;
}

function readConfig(): Config {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, "utf-8")) as Config;
  } catch {
    return {};
  }
}

function writeConfig(config: Config): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), { mode: 0o600 });
}

/** Saved key, falling back to the environment for terminal-launched runs. */
export function getApiKey(): string | undefined {
  return getApiKeySource().key;
}

export function getApiKeySource(): { key?: string; source: "file" | "env" | "none" } {
  const saved = readConfig().openaiApiKey;
  if (saved) return { key: saved, source: "file" };
  if (process.env.OPENAI_API_KEY) return { key: process.env.OPENAI_API_KEY, source: "env" };
  return { source: "none" };
}

export function setApiKey(key: string): void {
  const config = readConfig();
  config.openaiApiKey = key;
  writeConfig(config);
}

export function clearApiKey(): void {
  const config = readConfig();
  delete config.openaiApiKey;
  writeConfig(config);
}

/** Last 4 characters only — enough to recognise a key, useless if leaked. */
export function maskKey(key: string): string {
  return key.length <= 8 ? "••••" : `••••${key.slice(-4)}`;
}

export const CONFIG_PATH = CONFIG_FILE;
