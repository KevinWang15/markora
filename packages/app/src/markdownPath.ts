const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown", ".mdown", ".mkd", ".txt"]);

function pathBasename(filePath: string) {
  const segments = filePath.split(/[\\/]/u).filter(Boolean);
  return segments[segments.length - 1] ?? filePath;
}

export function documentNameFromPath(filePath: string | null) {
  return filePath ? pathBasename(filePath) : "Untitled.md";
}

export function isMarkdownPath(filePath: string) {
  const match = /\.[^./\\]+$/u.exec(pathBasename(filePath));
  return match ? MARKDOWN_EXTENSIONS.has(match[0].toLowerCase()) : false;
}

export function extractOpenPath(args: readonly string[]) {
  return args.find((argument) => !argument.startsWith("-") && isMarkdownPath(argument)) ?? null;
}
