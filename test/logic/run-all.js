/**
 * Runs every logic test in this directory with plain node.
 *
 *   node test/logic/run-all.js
 *
 * The extension is plain ES injected into a page, so its tests drive a jsdom
 * document rather than a bundler. `jsdom` is installed on demand and is not a
 * runtime dependency of the app.
 */
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");

const files = fs
  .readdirSync(__dirname)
  .filter((f) => f.endsWith(".test.js"))
  .sort();

let failed = 0;
for (const file of files) {
  process.stdout.write("\n" + file + "\n");
  try {
    const out = execFileSync(process.execPath, [path.join(__dirname, file)], {
      encoding: "utf8",
    });
    process.stdout.write(out.split("\n").slice(-2).join("\n") + "\n");
  } catch (e) {
    failed++;
    process.stdout.write((e.stdout || "") + "\n" + (e.stderr || "") + "\n");
  }
}
console.log(failed ? `\n${failed} test file(s) failed` : "\nall test files passed");
process.exit(failed ? 1 : 0);
