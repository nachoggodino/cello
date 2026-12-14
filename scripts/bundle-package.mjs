import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const outdir = resolve(root, "dist");
const manifest = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
const generated = "core/src/renderer/table-view-engine.generated.js";
await copyFile(resolve(root, "packages", generated), resolve(outdir, generated));
const reference = process.argv.includes("--reference");
const paths = reference ? ["dist/core/src/index.js", "dist/editor-core/src/index.js"] : [
  ...Object.values(manifest.exports)
    .map((conditions) => conditions.import)
    .filter(Boolean),
  ...Object.values(manifest.bin)
];
const entryPoints = paths.map((path) => {
  const input = resolve(root, reference ? path.replace(/^dist\//, "packages/").replace(/\.js$/, ".ts") : path);
  return { in: input, out: relative(outdir, resolve(root,path)).slice(0, -".js".length) };
});

// Bundle the emitted JavaScript, not the declarations. esbuild traces the tsc
// maps back to their TypeScript sources; tsc declarations stay intact.
const { outputFiles } = await build({
  entryPoints,
  outdir,
  allowOverwrite: true,
  bundle: true,
  splitting: true,
  chunkNames: reference ? "reference/[name]-[hash]" : "runtime/[name]-[hash]",
  format: "esm",
  platform: "node",
  packages: "external",
  target: "es2022",
  minifySyntax: true,
  minifyWhitespace: true,
  sourcemap: "linked",
  sourcesContent: false,
  write: false
});

const emittedFiles = reference ? [] : await readdir(outdir, { recursive: true });

// Declarations are public only when reachable from a manifest type entry.
// Walk actual TypeScript syntax (including inline import types) instead of
// maintaining a second manual list of private paths. Reference builds use
// source files, so they do not need private emitted declarations.
if (!reference) {
  const declarations = new Set(emittedFiles.filter(file => file.endsWith(".d.ts")));
  const reachable = new Set();
  const pending = Object.values(manifest.exports).flatMap(entry => entry.types ? [relative(outdir, resolve(root, entry.types))] : []);
  while (pending.length) {
    const file = pending.pop();
    if (reachable.has(file)) continue;
    if (!declarations.has(file)) throw new Error("Missing packaged declaration: " + file);
    reachable.add(file);
    const source = ts.createSourceFile(file, await readFile(resolve(outdir,file),"utf8"),ts.ScriptTarget.Latest,true);
    const visit = node => {
      let specifier;
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
      else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) specifier = node.argument.literal;
      else if (ts.isExternalModuleReference(node)) specifier = node.expression;
      if (specifier && ts.isStringLiteral(specifier) && specifier.text.startsWith(".")) {
        const path = relative(outdir,resolve(outdir,dirname(file),specifier.text.replace(/\.js$/,".d.ts")));
        pending.push(path);
      }
      ts.forEachChild(node,visit);
    };
    visit(source);
    for(const ref of source.referencedFiles) pending.push(relative(outdir,resolve(outdir,dirname(file),ref.fileName)));
  }
  await Promise.all([...declarations].filter(file=>!reachable.has(file)).map(file=>rm(resolve(outdir,file))));
}
const previousRuntimeFiles = emittedFiles.filter((path) => /\.js(?:\.map)?$/u.test(path));
await Promise.all(previousRuntimeFiles.map((path) => rm(resolve(outdir, path))));

// Keep maps at the public entrypoints, but internal declarations do not need
// navigation maps pointing to TypeScript sources that are not in the tarball.
const entryDeclarationMaps = new Set(entryPoints.map(({ out }) => `${out}.d.ts.map`));
const internalDeclarationMaps = emittedFiles.filter((file) => file.endsWith(".d.ts.map") && !entryDeclarationMaps.has(file));
await Promise.all(
  internalDeclarationMaps.map(async (file) => {
    const mapPath = resolve(outdir, file);
    const declarationPath = mapPath.slice(0, -".map".length);
    // An unreachable declaration has already been removed.
    const declaration = await readFile(declarationPath, "utf8").catch(error => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
    if(declaration !== undefined) await writeFile(declarationPath, declaration.replace(/\r?\n\/\/# sourceMappingURL=[^\r\n]*(?:\r?\n)?$/u, "\n"));
    await rm(mapPath);
  })
);
await Promise.all(
  outputFiles.map(async ({ path, contents }) => {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, contents);
  })
);
