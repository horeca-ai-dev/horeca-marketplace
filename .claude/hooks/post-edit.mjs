// PostToolUse hook (mentor review MR-G2): after Claude edits or writes a .ts/.tsx file, lint that file.
// Lint errors go back to Claude (exit code 2 + stderr) so it fixes them before moving on. Anything else
// (another file type, a file outside the project, a missing file) is ignored with exit code 0.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const projectDir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();

let filePath;
try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  filePath = input?.tool_input?.file_path;
} catch {
  process.exit(0);
}

if (typeof filePath !== "string" || !/\.(ts|tsx)$/.test(filePath)) process.exit(0);

const absolute = path.resolve(projectDir, filePath);
const relative = path.relative(projectDir, absolute);
if (relative.startsWith("..") || path.isAbsolute(relative) || !existsSync(absolute)) process.exit(0);

const result = spawnSync(
  process.execPath,
  [path.join(projectDir, "node_modules", "eslint", "bin", "eslint.js"), "--max-warnings=0", relative],
  { cwd: projectDir, encoding: "utf8" },
);

if (result.status === 0) process.exit(0);

process.stderr.write(
  `ESLint found problems in ${relative} — fix them before going on:\n${result.stdout}${result.stderr}`,
);
process.exit(2);
