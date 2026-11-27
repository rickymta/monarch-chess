/** Usage: node src/validate-cli.ts [dir]. Exits 1 when any error is found. */
import path from "node:path";
import { validateModelDir } from "./validate.ts";

const defaultDir = path.resolve(import.meta.dirname, "../../../apps/web/public/models/characters");
const dir = path.resolve(process.argv[2] ?? defaultDir);

const issues = await validateModelDir(dir);
for (const i of issues) console.log(`${i.level.toUpperCase().padEnd(5)} ${i.file}: ${i.message}`);
const errors = issues.filter((i) => i.level === "error").length;
const warns = issues.length - errors;
console.log(`${dir}: ${errors} error(s), ${warns} warning(s)`);
process.exit(errors > 0 ? 1 : 0);
