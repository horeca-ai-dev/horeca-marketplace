/**
 * A Server Component may import COMPONENTS from a "use client" file — nothing else.
 *
 * On the server every export of a "use client" module is a client REFERENCE (a placeholder React sends to
 * the browser), not the value. A component works through it; a constant or a function does not: the
 * server gets the placeholder, TypeScript and the build stay green, and the code silently does the wrong
 * thing. That was the bug of D6-A2: the product form pages read `searchParams[CATEGORY_PARAM]` with a
 * `CATEGORY_PARAM` imported from the form's client file — always undefined, so the chosen category was
 * never drawn and the form said "Ova kategorija više nije dostupna".
 *
 * This test reads the sources: every server module under src/app and src/components, every named import
 * that resolves to a "use client" file, must be a type or a PascalCase name (a component). Shared values
 * belong in a module without the directive (e.g. `hrefs.ts`).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOTS = [join(SRC, "app"), join(SRC, "components")];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** The directive must be the first statement: only comments and blank lines may come before it. */
export function isClientModule(source: string): boolean {
  const code = source.replace(/^(\s*(\/\/[^\n]*|\/\*[\s\S]*?\*\/))*\s*/, "");
  return /^["']use client["']/.test(code);
}

function resolveImport(from: string, specifier: string): string | null {
  const base = specifier.startsWith("@/")
    ? join(SRC, specifier.slice(2))
    : specifier.startsWith(".")
      ? resolve(dirname(from), specifier)
      : null; // a package
  if (!base) return null;
  for (const candidate of [
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** `import { A, type B, c as d } from "x"` → [{ names: ["A", "c"], specifier: "x" }] (types left out). */
export function valueImports(
  source: string,
): { names: string[]; specifier: string }[] {
  const found: { names: string[]; specifier: string }[] = [];
  const pattern = /import\s+(type\s+)?\{([^}]*)\}\s+from\s+["']([^"']+)["']/g;
  for (const match of source.matchAll(pattern)) {
    if (match[1]) continue; // `import type { … }`
    const names = match[2]!
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part !== "" && !part.startsWith("type "))
      .map((part) => part.split(/\s+as\s+/)[0]!);
    found.push({ names, specifier: match[3]! });
  }
  return found;
}

/** PascalCase with at least one lowercase letter: `ProductForm` yes, `CATEGORY_PARAM` and `useX` no. */
const isComponentName = (name: string) =>
  /^[A-Z][A-Za-z0-9]*$/.test(name) && /[a-z]/.test(name);

describe("the server / client boundary", () => {
  it("recognises a client module and reads value imports", () => {
    expect(isClientModule('"use client";\nexport const A = 1;')).toBe(true);
    expect(isClientModule('/** doc */\n\n"use client";\n')).toBe(true);
    expect(isClientModule('import x from "y";\n"use client";')).toBe(false);
    expect(
      valueImports(
        'import {\n  CATEGORY_PARAM,\n  ProductForm,\n  type Props,\n} from "./form";\nimport type { T } from "./t";',
      ),
    ).toEqual([
      { names: ["CATEGORY_PARAM", "ProductForm"], specifier: "./form" },
    ]);
    expect(isComponentName("ProductForm")).toBe(true);
    expect(isComponentName("CATEGORY_PARAM")).toBe(false);
    expect(isComponentName("useResetFiltersHref")).toBe(false);
  });

  it("no server module imports a non-component value from a 'use client' file", () => {
    const violations: string[] = [];
    for (const file of ROOTS.flatMap(sourceFiles)) {
      const source = readFileSync(file, "utf8");
      if (isClientModule(source)) continue;
      for (const { names, specifier } of valueImports(source)) {
        const target = resolveImport(file, specifier);
        if (!target || !isClientModule(readFileSync(target, "utf8"))) continue;
        for (const name of names) {
          if (!isComponentName(name)) {
            violations.push(
              `${relative(SRC, file)} imports ${name} from ${relative(SRC, target)}`,
            );
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
