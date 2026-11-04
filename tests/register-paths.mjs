import fs from "node:fs";
import module from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = process.cwd();

function resolveCandidateFile(basePath) {
  const candidates = [
    basePath,
    `${basePath}.ts`,
    `${basePath}.tsx`,
    `${basePath}.js`,
    `${basePath}.mjs`,
    path.join(basePath, "index.ts"),
    path.join(basePath, "index.js"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return pathToFileURL(candidate).href;
    }
  }
  return null;
}

if (typeof module.registerHooks === "function") {
  module.registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "next/headers") {
        return {
          url: pathToFileURL(path.join(ROOT, "tests/mocks/next-headers.mjs"))
            .href,
          shortCircuit: true,
        };
      }
      if (specifier === "next/navigation") {
        return {
          url: pathToFileURL(path.join(ROOT, "tests/mocks/next-navigation.mjs"))
            .href,
          shortCircuit: true,
        };
      }
      if (specifier === "next/cache") {
        return {
          url: pathToFileURL(path.join(ROOT, "tests/mocks/next-cache.mjs"))
            .href,
          shortCircuit: true,
        };
      }
      if (specifier === "next/server") {
        return {
          url: pathToFileURL(
            path.join(ROOT, "node_modules/next/dist/server/web/exports/index.js")
          ).href,
          shortCircuit: true,
        };
      }
      if (specifier.startsWith("@/")) {
        const target = path.join(ROOT, specifier.slice(2));
        const resolved = resolveCandidateFile(target);
        if (resolved) {
          return { url: resolved, shortCircuit: true };
        }
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url.endsWith(".tsx")) {
        const filePath = fileURLToPath(url);
        const rawSource = fs.readFileSync(filePath, "utf8");
        const transpiled = ts.transpileModule(rawSource, {
          fileName: filePath,
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            jsx: ts.JsxEmit.ReactJSX,
          },
        });
        return {
          format: "module",
          source: transpiled.outputText,
          shortCircuit: true,
        };
      }
      return nextLoad(url, context);
    },
  });
}
