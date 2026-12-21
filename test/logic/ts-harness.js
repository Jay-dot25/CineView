/**
 * Compile app TypeScript with the project's own `tsc` and load the emitted
 * CommonJS from inside the repo, so tests assert on the real modules instead
 * of a re-implementation. Shared by the viewer tests; the `@/` alias is
 * patched onto the temp out-dir with a module resolver hook.
 *
 * Not a `*.test.js` file, so `run-all.js` does not execute it directly.
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const Module = require("module");

const ROOT = path.join(__dirname, "..", "..");

let aliasPatched = false;

function compileTs(files) {
  const out = fs.mkdtempSync(path.join(ROOT, ".ts-test-"));
  const projectPath = path.join(ROOT, ".cineview-test-tsconfig.json");
  let compiled = false;
  let compilerOutput = "";
  try {
    fs.writeFileSync(
      projectPath,
      JSON.stringify(
        {
          compilerOptions: {
            target: "ES2020",
            module: "commonjs",
            moduleResolution: "node",
            baseUrl: ".",
            paths: { "@/*": ["./src/*"] },
            outDir: out,
            skipLibCheck: true,
            esModuleInterop: true,
            resolveJsonModule: true,
            allowJs: true,
            strict: false,
            noEmit: false,
            isolatedModules: false,
            types: [],
          },
          files,
        },
        null,
        2
      )
    );
    execFileSync(
      process.execPath,
      [path.join(ROOT, "node_modules", "typescript", "bin", "tsc"), "-p", projectPath],
      { cwd: ROOT, stdio: "pipe" }
    );
    compiled = true;
  } catch (e) {
    compilerOutput = String(e.stdout || "") + String(e.stderr || "");
  } finally {
    try {
      fs.unlinkSync(projectPath);
    } catch {
      /* already gone */
    }
  }

  if (!compiled) {
    try {
      fs.rmSync(out, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    throw new Error("the modules under test did not compile:\n" + compilerOutput);
  }

  if (!aliasPatched) {
    aliasPatched = true;
    const originalResolve = Module._resolveFilename;
    Module._resolveFilename = function (request, parent, isMain, options) {
      if (request.startsWith("@/")) {
        const target = path.join(out, request.slice(2));
        for (const ext of [".js", ".ts", ".tsx", "/index.js"]) {
          if (fs.existsSync(target + ext)) {
            return originalResolve.call(this, target + ext, parent, isMain, options);
          }
        }
        return originalResolve.call(this, target, parent, isMain, options);
      }
      return originalResolve.call(this, request, parent, isMain, options);
    };
  }

  return {
    out,
    load(rel) {
      return require(path.join(out, rel));
    },
    cleanup() {
      try {
        fs.rmSync(out, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    },
  };
}

module.exports = { compileTs, ROOT };
