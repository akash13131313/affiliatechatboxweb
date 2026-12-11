/**
 * Fails (exit 1) when the Content-Security-Policy in netlify.toml differs from the
 * production policy built by src/lib/security-headers.ts.
 *
 * Both copies are enforced by the browser in production, so they must be identical.
 * Run: `npm run check:csp` (also part of `prebuild`).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

async function cspFromSource() {
  const source = readFileSync(join(root, "src/lib/security-headers.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const mod = await import(
    `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
  );
  const header = mod
    .getSecurityHeaders(true)
    .find((h) => h.key === "Content-Security-Policy");
  if (!header) throw new Error("getSecurityHeaders(true) returned no Content-Security-Policy");
  return header.value;
}

function cspFromNetlifyToml() {
  const toml = readFileSync(join(root, "netlify.toml"), "utf8");
  const match = toml.match(/^\s*Content-Security-Policy\s*=\s*"([^"]*)"\s*$/m);
  if (!match) throw new Error("No Content-Security-Policy line found in netlify.toml");
  return match[1];
}

const fromSource = await cspFromSource();
const fromToml = cspFromNetlifyToml();

if (fromSource === fromToml) {
  console.log("CSP check: netlify.toml matches src/lib/security-headers.ts");
} else {
  const split = (v) => v.split(";").map((d) => d.trim()).filter(Boolean);
  const a = split(fromSource);
  const b = split(fromToml);
  console.error("CSP check FAILED: netlify.toml and src/lib/security-headers.ts differ.\n");
  for (const d of a) if (!b.includes(d)) console.error(`  only in security-headers.ts: ${d}`);
  for (const d of b) if (!a.includes(d)) console.error(`  only in netlify.toml:        ${d}`);
  console.error("\nPaste this line into netlify.toml ([headers.values]):\n");
  console.error(`    Content-Security-Policy = "${fromSource}"\n`);
  process.exit(1);
}
