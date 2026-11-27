/**
 * Usage: node src/validate-cli.ts [dir]. Without `dir` validates the characters and the env
 * model folders; a `dir` holding `kit.glb` is validated as environment files. Exits 1 on errors.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { type Issue, validateEnvDir, validateModelDir } from "./validate.ts";

const modelsDir = path.resolve(import.meta.dirname, "../../../apps/web/public/models");
const arg = process.argv[2] ? path.resolve(process.argv[2]) : null;
const targets: { dir: string; env: boolean }[] = arg
  ? [{ dir: arg, env: existsSync(path.join(arg, "kit.glb")) }]
  : [
      { dir: path.join(modelsDir, "characters"), env: false },
      { dir: path.join(modelsDir, "env"), env: true },
    ];

let errors = 0;
for (const { dir, env } of targets) {
  const issues: Issue[] = await (env ? validateEnvDir(dir) : validateModelDir(dir));
  for (const i of issues) console.log(`${i.level.toUpperCase().padEnd(5)} ${i.file}: ${i.message}`);
  const e = issues.filter((i) => i.level === "error").length;
  errors += e;
  console.log(`${dir}: ${e} error(s), ${issues.length - e} warning(s)`);
}
process.exit(errors > 0 ? 1 : 0);
