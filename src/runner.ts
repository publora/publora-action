import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";

export function getInput(name: string, env: NodeJS.ProcessEnv = process.env): string {
  return (env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`] ?? "").trim();
}

export function escapeData(value: string): string {
  return value.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

export function mask(secret: string): void {
  if (secret) console.log(`::add-mask::${escapeData(secret)}`);
}

export function info(message: string): void {
  console.log(message);
}

export function notice(message: string): void {
  console.log(`::notice::${escapeData(message)}`);
}

export function warning(message: string): void {
  console.log(`::warning::${escapeData(message)}`);
}

export function error(message: string): void {
  console.log(`::error::${escapeData(message)}`);
}

// Changelog text is untrusted: a line like "::add-mask::" or "::stop-commands::"
// must reach the log as text, not as a runner command.
export function printUntrusted(title: string, text: string): void {
  const token = randomUUID();
  console.log(`::group::${escapeData(title)}`);
  console.log(`::stop-commands::${token}`);
  console.log(text);
  console.log(`::${token}::`);
  console.log("::endgroup::");
}

export function setOutput(name: string, value: string, env: NodeJS.ProcessEnv = process.env): void {
  const file = env.GITHUB_OUTPUT;
  if (!file) return;
  const delimiter = `ghadelimiter_${randomUUID()}`;
  appendFileSync(file, `${name}<<${delimiter}\n${value}\n${delimiter}\n`);
}

export function appendSummary(markdown: string, env: NodeJS.ProcessEnv = process.env): void {
  const file = env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, `${markdown}\n`);
}
