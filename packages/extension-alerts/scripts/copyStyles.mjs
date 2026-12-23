import { copyFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const outputPath = resolve(scriptDir, "../dist/styles.css");
await mkdir(dirname(outputPath), { recursive: true });
await copyFile(resolve(scriptDir, "../../core/src/alerts.css"), outputPath);
