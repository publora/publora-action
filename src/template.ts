export const DEFAULT_TEMPLATE = "{{name}} {{version}}\n\n{{body}}";

const PLACEHOLDER = /\{\{\s*([\w-]+)\s*\}\}/g;

export function render(template: string, values: Record<string, string>): string {
  const unknown = [...template.matchAll(PLACEHOLDER)]
    .map((match) => match[1] ?? "")
    .filter((name) => !Object.hasOwn(values, name));
  if (unknown.length) {
    throw new Error(
      `Unknown template placeholder: ${[...new Set(unknown)].join(", ")}. ` +
        `Available: ${Object.keys(values).join(", ")}`,
    );
  }
  return template
    .replace(PLACEHOLDER, (_, name: string) => values[name] ?? "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
