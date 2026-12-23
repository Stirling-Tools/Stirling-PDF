import react from "@vitejs/plugin-react-swc";
import { compression, defineAlgorithm } from "vite-plugin-compression2";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path, { resolve } from "node:path";
import { constants, brotliCompress, gzip } from "node:zlib";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createLogger, defineConfig, loadEnv } from "vite";
import type { Connect, PluginOption, Rollup } from "vite";
import type { PreRenderedAsset } from "rollup";
import tsconfigPaths from "vite-tsconfig-paths";
// oxlint-disable-next-line no-restricted-imports -- config runs in node, before the aliases exist
import { iconSvgr } from "./scripts/icons/svgrOptions.mts";
// oxlint-disable-next-line no-restricted-imports -- config runs in node, before the aliases exist
import { embedpdfEnginesPlugin } from "./scripts/embedpdfEnginesPatch.mts";
import { viteStaticCopy } from "vite-plugin-static-copy";

const gzipPromise = promisify(gzip);
const brotliPromise = promisify(brotliCompress);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

// UV_THREADPOOL_SIZE is set by the build entrypoints (the Taskfiles and the
// frontend Dockerfile): loading this config already touches the pool, so it
// cannot be set here.

// One list so the plugin's regex and the walk cannot drift.
const COMPRESSION_EXCLUDED_EXTENSIONS = [
  ".gz",
  ".br",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".avif",
  ".ico",
  ".woff",
  ".woff2",
];
const COMPRESSION_EXCLUDE_REGEX = new RegExp(
  `\\.(${COMPRESSION_EXCLUDED_EXTENSIONS.map((e) => e.slice(1)).join("|")})$`,
);
const EXCLUDED_EXTENSION_SET = new Set(COMPRESSION_EXCLUDED_EXTENSIONS);

// Cloudflare's extension-based cache list omits .mjs, so pdf.js's hashed worker
// assets would bypass its edge cache. Renaming at emission also lets Rollup
// rewrite the `new URL(..., import.meta.url)` references; worker sub-builds need
// the same option because they do not inherit the main build's output options.
const mjsToJsAssetFileNames = (assetInfo: PreRenderedAsset) =>
  assetInfo.names.some((name) => name.endsWith(".mjs"))
    ? "assets/[name]-[hash].js"
    : "assets/[name]-[hash][extname]";

// A variant only earns its place when it is meaningfully smaller than the source
// it shadows; the encoders happily emit a sidecar larger than a small or already
// compressed file. The bundler pass drops non-shrinking variants too
// (skipIfLargerOrEqual) and this walk treats its output as fresh, so the two
// passes agree in practice.
const MIN_COMPRESSION_RATIO = 0.98;

/** True when `sibling` exists and is at least as new as the source. */
async function isFresh(
  sibling: string,
  sourceMtimeMs: number,
): Promise<boolean> {
  try {
    return (await fs.stat(sibling)).mtimeMs >= sourceMtimeMs;
  } catch {
    return false;
  }
}

/** Writes through a same-directory temp file so a reader never sees a partial sidecar. */
async function writeVariant(target: string, bytes: Uint8Array): Promise<void> {
  const temp = `${target}.${process.pid}.${randomUUID()}.tmp`;
  await fs.writeFile(temp, bytes);
  await fs.rename(temp, target);
}

async function writeVariantIfSmaller(
  target: string,
  encoded: Uint8Array,
  sourceLength: number,
): Promise<void> {
  if (encoded.length < sourceLength * MIN_COMPRESSION_RATIO) {
    await writeVariant(target, encoded);
  } else {
    // Never leave a variant that shadows the source without a real saving.
    await fs.rm(target, { force: true });
  }
}

/** Compresses one file under `distDir`; paths outside it are ignored. */
async function compressFile(file: string, distDir: string): Promise<void> {
  const resolved = path.resolve(file);
  if (!resolved.startsWith(`${path.resolve(distDir)}${path.sep}`)) return;

  const ext = path.extname(resolved).toLowerCase();
  if (EXCLUDED_EXTENSION_SET.has(ext)) return;

  const gzPath = `${resolved}.gz`;
  const brPath = `${resolved}.br`;

  // The bundler pass wrote some siblings; the walk runs over an existing dist,
  // so a stale one has to be replaced rather than trusted. Each encoding is
  // checked independently: a fresh .br next to a stale .gz is not a pair.
  const source = await fs.stat(resolved);
  const [gzFresh, brFresh] = await Promise.all([
    isFresh(gzPath, source.mtimeMs),
    isFresh(brPath, source.mtimeMs),
  ]);
  if (gzFresh && brFresh) return;

  // A source that shrank below the threshold must not keep serving the variants
  // left over from when it was larger.
  if (source.size < 1024) {
    await Promise.all([
      fs.rm(gzPath, { force: true }),
      fs.rm(brPath, { force: true }),
    ]);
    return;
  }

  const content = await fs.readFile(resolved);
  const [gzipped, brotlied] = await Promise.all([
    gzipPromise(content, { level: 9 }),
    brotliPromise(content, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: 11,
      },
    }),
  ]);
  await Promise.all([
    writeVariantIfSmaller(gzPath, gzipped, content.length),
    writeVariantIfSmaller(brPath, brotlied, content.length),
  ]);
}

// Batching bounds the zlib queue: 16 files with both encoders in flight is up
// to 32 jobs against the 16-thread libuv pool set by the build entrypoints.
const COMPRESSION_BATCH_FILES = 16;

async function compressFiles(files: string[], distDir: string): Promise<void> {
  for (let i = 0; i < files.length; i += COMPRESSION_BATCH_FILES) {
    await Promise.all(
      files
        .slice(i, i + COMPRESSION_BATCH_FILES)
        .map((f) => compressFile(f, distDir)),
    );
  }
}

type ManualChunkMeta = Parameters<Rollup.GetManualChunk>[1];

const startupModulesByOutput = new WeakMap<ManualChunkMeta, Set<string>>();
const toolOperationConfigModulesByOutput = new WeakMap<
  ManualChunkMeta,
  Set<string>
>();
const TOOL_COMPONENT_OPERATION_HOOK =
  /\/src\/editor\/core\/components\/tools\/[^/]+\/use(?:AddPageNumbers|AddStamp)Operation\.ts$/;

/**
 * The modules the entry imports statically: these load before first render, so
 * a chunk every page loads should hold only them. Memoized per output because
 * Rollup hands manualChunks the module graph once per output.
 */
function startupModules(meta: ManualChunkMeta): Set<string> {
  let modules = startupModulesByOutput.get(meta);
  if (modules) return modules;
  modules = new Set();
  const queue = [...meta.getModuleIds()].filter(
    (id) => meta.getModuleInfo(id)?.isEntry,
  );
  for (const id of queue) {
    if (modules.has(id)) continue;
    modules.add(id);
    queue.push(...(meta.getModuleInfo(id)?.importedIds ?? []));
  }
  startupModulesByOutput.set(meta, modules);
  return modules;
}

/**
 * Tool operation configs load only when automation or a tool needs them.
 * Their hook modules are shared with lazy tool screens, which Rollup otherwise
 * splits into one request per hook. Group only those hook modules; utilities
 * shared with first-screen code stay in the startup graph.
 */
function toolOperationConfigModules(meta: ManualChunkMeta): Set<string> {
  let modules = toolOperationConfigModulesByOutput.get(meta);
  if (modules) return modules;
  const startup = startupModules(meta);
  const queue = [...meta.getModuleIds()].filter((id) =>
    id.endsWith("/src/editor/core/data/toolOperationConfigs.ts"),
  );
  const seen = new Set<string>();
  modules = new Set();
  for (const id of queue) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (id.includes("node_modules") || id.startsWith("\0")) continue;
    queue.push(...(meta.getModuleInfo(id)?.importedIds ?? []));
    if (startup.has(id)) continue;
    if (
      (id.includes("/src/editor/core/hooks/tools/") &&
        // The viewer reads this tool's defaults directly on first open.
        !id.endsWith("/hooks/tools/redact/useRedactParameters.ts")) ||
      TOOL_COMPONENT_OPERATION_HOOK.test(id)
    ) {
      modules.add(id);
    }
  }
  toolOperationConfigModulesByOutput.set(meta, modules);
  return modules;
}

/**
 * The npm package a normalized module id belongs to, or null for app code. Ids
 * are absolute paths, often through a pnpm store, so the package is the segment
 * after the last node_modules. Matching on that segment, rather than a raw path
 * substring, keeps a directory that merely looks like a package from steering
 * the split.
 */
function packageNameOf(id: string): string | null {
  const marker = "node_modules/";
  const index = id.lastIndexOf(marker);
  // Reject a match inside a longer directory name such as "my-node_modules".
  if (index === -1 || (index > 0 && id[index - 1] !== "/")) return null;
  const [first, second] = id.slice(index + marker.length).split("/");
  if (!first) return null;
  return first.startsWith("@") ? `${first}/${second ?? ""}` : first;
}

function inScope(pkg: string, scope: string): boolean {
  return pkg === scope || pkg.startsWith(`${scope}/`);
}

// react-markdown and its remark/micromark/mdast/hast closure is heavy and only
// needed when a disclaimer, document or chat message renders. Matching on the
// package name keeps an app file named like one of these out of the chunk.
const MARKDOWN_PACKAGE_PREFIXES = [
  "remark-",
  "rehype-",
  "micromark",
  "mdast-",
  "hast-",
  "unist-",
  "estree-util-",
  "style-to-",
  "character-entities",
  "vfile",
] as const;
const MARKDOWN_PACKAGES = new Set([
  "react-markdown",
  "unified",
  "parse-entities",
  "decode-named-character-reference",
  "markdown-table",
  "devlop",
  "longest-streak",
  "ccount",
  "zwitch",
  "trough",
  "bail",
  "is-plain-obj",
  "property-information",
  "space-separated-tokens",
  "comma-separated-tokens",
  "trim-lines",
  "html-url-attributes",
  "@ungap/structured-clone",
]);

function isMarkdownPackage(pkg: string): boolean {
  return (
    MARKDOWN_PACKAGES.has(pkg) ||
    MARKDOWN_PACKAGE_PREFIXES.some((prefix) => pkg.startsWith(prefix))
  );
}

// Mantine's root entry re-exports every component. Because entry and lazy
// chunks all import that one barrel, Rollup hoists every component used
// anywhere in the app into a chunk the entry loads. Rewriting app imports to
// the component's own module keeps each screen's Mantine components with it;
// the barrel refactor is build-only and leaves tests/Storybook untouched.
const MANTINE_VIRTUAL_PREFIX = "virtual:mantine-core/";

let mantineStyleImportsCache: string | null = null;

/** App source imports, or none when the package is unused. */
function mantineNamedImports(
  sourceDir: string,
  packageName: string,
): Set<string> {
  const names = new Set<string>();
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules" && entry.name !== "tests") {
          visit(file);
        }
        continue;
      }
      if (
        !/\.(?:[cm]?ts|tsx)$/.test(entry.name) ||
        /\.(?:test|stories|d)\./.test(entry.name)
      ) {
        continue;
      }
      const code = readFileSync(file, "utf8");
      if (
        !code.includes(`"${packageName}"`) &&
        !code.includes(`'${packageName}'`)
      ) {
        continue;
      }
      const importRe = new RegExp(
        `import\\s+(?!type\\b)(?:[\\w$]+\\s*,\\s*)?\\{([^}]+)\\}\\s+from\\s+["']${packageName.replace("/", "\\/")}["']`,
        "g",
      );
      for (const match of code.matchAll(importRe)) {
        for (const raw of match[1].split(",")) {
          const part = raw.trim();
          if (!part || part.startsWith("type ")) continue;
          names.add(part.split(/\s+as\s+/)[0].trim());
        }
      }
    }
  };
  visit(sourceDir);
  return names;
}

/**
 * Import only the Mantine core component styles the app actually uses. The
 * package's root styles.css carries every component (~70 KB compressed); each
 * component module's CSS-module hashes identify its own stylesheet, and the
 * ES module graph adds components they render internally.
 */
function usedMantineStyleFiles(): string[] {
  const coreDir = path.resolve(__dirname, "node_modules/@mantine/core");
  const esmDir = path.join(coreDir, "esm");
  const stylesDir = path.join(coreDir, "styles");
  const exportToModule = new Map<string, string>();

  for (const line of readFileSync(path.join(esmDir, "index.mjs"), "utf8").split(
    "\n",
  )) {
    const match = line.match(/^export \{([^}]+)\} from '(\.[^']+)';/);
    if (!match) continue;
    for (const part of match[1].split(",")) {
      const [local, exported = local] = part
        .trim()
        .split(/\s+as\s+/)
        .map((name) => name.trim());
      if (exported) exportToModule.set(exported, match[2]);
    }
  }

  const componentDirs = new Set<string>();
  const visited = new Set<string>();
  const visitModule = (file: string) => {
    const resolved = path.resolve(file);
    if (visited.has(resolved) || !existsSync(resolved)) return;
    visited.add(resolved);
    const relative = path.relative(esmDir, resolved);
    const component = relative.match(/^components\/([^/]+)/);
    if (component) componentDirs.add(component[1]);
    const code = readFileSync(resolved, "utf8");
    for (const match of code.matchAll(/from\s+["'](\.[^"']+)["']/g)) {
      let target = path.resolve(path.dirname(resolved), match[1]);
      if (!path.extname(target)) target += ".mjs";
      visitModule(target);
    }
  };

  for (const name of mantineNamedImports(
    path.resolve(__dirname, "src"),
    "@mantine/core",
  )) {
    const moduleFile = exportToModule.get(name);
    if (moduleFile) visitModule(path.resolve(esmDir, moduleFile));
  }

  const styleFiles = readdirSync(stylesDir).filter(
    (name) => name.endsWith(".css") && !name.endsWith(".layer.css"),
  );
  const styleText = new Map(
    styleFiles.map((name) => [
      name,
      readFileSync(path.join(stylesDir, name), "utf8"),
    ]),
  );
  const styles = new Set([
    "baseline.css",
    "global.css",
    "default-css-variables.css",
  ]);

  for (const dir of componentDirs) {
    const componentDir = path.join(esmDir, "components", dir);
    const hashes = new Set<string>();
    const collectHashes = (current: string) => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const file = path.join(current, entry.name);
        if (entry.isDirectory()) {
          collectHashes(file);
        } else if (entry.name.endsWith(".module.css.mjs")) {
          for (const match of readFileSync(file, "utf8").matchAll(
            /"(m_[a-z0-9]+)"/g,
          )) {
            hashes.add(match[1]);
          }
        }
      }
    };
    if (existsSync(componentDir)) collectHashes(componentDir);
    for (const hash of hashes) {
      for (const [name, css] of styleText) {
        if (css.includes(`.${hash}`)) styles.add(name);
      }
    }
  }

  return [...styles].sort((a, b) => {
    const base = ["baseline.css", "global.css", "default-css-variables.css"];
    const ai = base.indexOf(a);
    const bi = base.indexOf(b);
    if (ai !== -1 || bi !== -1)
      return (ai === -1 ? base.length : ai) - (bi === -1 ? base.length : bi);
    return a.localeCompare(b);
  });
}

function mantineStyleImports(): string {
  if (mantineStyleImportsCache !== null) return mantineStyleImportsCache;
  mantineStyleImportsCache = usedMantineStyleFiles()
    .map((file) => `import "@mantine/core/styles/${file}";`)
    .join("\n");
  return mantineStyleImportsCache;
}

/**
 * The editor's `@editor/ui` barrel re-exports every design-system component.
 * Direct imports keep each screen's components with it instead of making the
 * startup chunks import the whole barrel. Build-only; tests keep the barrel.
 */
function editorUiExportModules(): Map<string, string> {
  const uiDir = path.resolve(__dirname, "src/editor/core/ui");
  const index = readFileSync(path.join(uiDir, "index.ts"), "utf8");
  const modules = [
    ...index.matchAll(/export \* from "@editor\/ui\/([^"]+)"/g),
  ].map((match) => match[1]);
  const exports = new Map<string, string>();
  const visiting = new Set<string>();

  const visit = (moduleName: string) => {
    if (visiting.has(moduleName)) return;
    visiting.add(moduleName);
    const file = [
      `${moduleName}.tsx`,
      `${moduleName}.ts`,
      `${moduleName}/index.tsx`,
      `${moduleName}/index.ts`,
    ]
      .map((name) => path.join(uiDir, name))
      .find((candidate) => existsSync(candidate));
    if (!file) return;
    const code = readFileSync(file, "utf8");
    for (const match of code.matchAll(
      /^(?:export\s+(?:declare\s+)?(?:async\s+)?(?:function|const|let|var|class|enum|type|interface)\s+)([A-Za-z0-9_$]+)/gm,
    )) {
      if (!exports.has(match[1])) exports.set(match[1], moduleName);
    }
    for (const match of code.matchAll(/^export\s*\{([^}]+)\}/gm)) {
      for (const raw of match[1].split(",")) {
        const part = raw.trim().replace(/^type\s+/, "");
        if (!part) continue;
        const name = part
          .split(/\s+as\s+/)
          .pop()
          ?.trim();
        if (name && !exports.has(name)) exports.set(name, moduleName);
      }
    }
    for (const match of code.matchAll(
      /export \* from "@editor\/ui\/([^"]+)"/g,
    )) {
      visit(match[1]);
      for (const [name, source] of exports) {
        if (source === match[1]) exports.set(name, moduleName);
      }
    }
  };
  for (const moduleName of modules) visit(moduleName);
  return exports;
}

function editorUiDeepImportsPlugin(): PluginOption {
  const exports = editorUiExportModules();
  const importRe =
    /^import\s+(type\s+)?\{([^}]+)\}\s+from\s+["']@editor\/ui["'];?/gm;

  return {
    name: "editor-ui-deep-imports",
    apply: "build",
    transform(code, id) {
      if (
        id.includes("node_modules") ||
        (!code.includes('from "@editor/ui"') &&
          !code.includes("from '@editor/ui'"))
      ) {
        return null;
      }
      let changed = false;
      const next = code.replace(
        importRe,
        (full, typeKeyword: string | undefined, bodyRaw: string): string => {
          if (typeKeyword) {
            const byModule = new Map<string, string[]>();
            for (const raw of bodyRaw.split(",")) {
              const part = raw.trim();
              if (!part) continue;
              const cleaned = part.replace(/^type\s+/, "");
              const imported = cleaned.split(/\s+as\s+/)[0].trim();
              const moduleName = exports.get(imported);
              if (!moduleName) return full;
              const specs = byModule.get(moduleName) ?? [];
              specs.push(cleaned);
              byModule.set(moduleName, specs);
            }
            if (byModule.size === 0) return full;
            changed = true;
            return [...byModule]
              .map(
                ([moduleName, specs]) =>
                  `import type { ${specs.join(", ")} } from "@editor/ui/${moduleName}";`,
              )
              .join("\n");
          }
          const byModule = new Map<string, string[]>();
          for (const raw of bodyRaw.split(",")) {
            const part = raw.trim();
            if (!part) continue;
            const typeOnly = part.startsWith("type ");
            const cleaned = typeOnly ? part.slice(5).trim() : part;
            const imported = cleaned.split(/\s+as\s+/)[0].trim();
            const moduleName = exports.get(imported);
            if (!moduleName) return full;
            const specs = byModule.get(moduleName) ?? [];
            specs.push(typeOnly ? `type ${cleaned}` : cleaned);
            byModule.set(moduleName, specs);
          }
          if (byModule.size === 0) return full;
          changed = true;
          return [...byModule]
            .map(
              ([moduleName, specs]) =>
                `import { ${specs.join(", ")} } from "@editor/ui/${moduleName}";`,
            )
            .join("\n");
        },
      );
      return changed ? { code: next, map: null } : null;
    },
  };
}

function mantineDeepImportsPlugin(): PluginOption {
  const esmDir = path.resolve(__dirname, "node_modules/@mantine/core/esm");
  const exportToModule = new Map<string, { local: string; file: string }>();
  for (const line of readFileSync(path.join(esmDir, "index.mjs"), "utf8").split(
    "\n",
  )) {
    const match = line.match(/^export \{([^}]+)\} from '(\.[^']+)';/);
    if (!match) continue;
    for (const part of match[1].split(",")) {
      const [local, exported = local] = part
        .trim()
        .split(/\s+as\s+/)
        .map((name) => name.trim());
      exportToModule.set(exported, { local, file: match[2] });
    }
  }

  const importRe =
    /^import\s+(type\s+)?(\{[^}]*\}|[A-Za-z0-9_$*,\s]+)\s+from\s+["']@mantine\/core["'];?/gm;

  return {
    name: "mantine-deep-imports",
    apply: "build",
    enforce: "pre",
    resolveId(id) {
      if (!id.startsWith(MANTINE_VIRTUAL_PREFIX)) return null;
      const resolved = path.resolve(
        esmDir,
        id.slice(MANTINE_VIRTUAL_PREFIX.length),
      );
      return resolved.startsWith(`${esmDir}${path.sep}`) ? resolved : null;
    },
    transform(code, id) {
      let changed = false;
      const request = id.replaceAll("\\", "/");
      if (request.endsWith("/src/index.tsx")) {
        const next = code.replace(
          /import\s+["']@mantine\/core\/styles\.css["'];?/,
          () => mantineStyleImports(),
        );
        if (next !== code) {
          code = next;
          changed = true;
        }
      }
      if (
        id.includes("node_modules") ||
        (!code.includes('"@mantine/core"') && !code.includes("'@mantine/core'"))
      ) {
        return changed ? { code, map: null } : null;
      }
      const next = code.replace(
        importRe,
        (full, typeKeyword: string | undefined, bodyRaw: string): string => {
          if (typeKeyword) return full;
          const body = bodyRaw.trim();
          if (!body.startsWith("{")) return full;
          const byFile = new Map<string, string[]>();
          const typeOnly: string[] = [];
          for (const rawPart of body.slice(1, -1).split(",")) {
            const part = rawPart.trim();
            if (!part) continue;
            if (part.startsWith("type ")) {
              typeOnly.push(part.slice(5).trim());
              continue;
            }
            const [imported, localName] = part
              .split(/\s+as\s+/)
              .map((name) => name.trim());
            const target = exportToModule.get(imported);
            if (!target) {
              // The barrel's runtime exports are all listed in index.mjs;
              // anything else imported from the root is a TypeScript type.
              typeOnly.push(part);
              continue;
            }
            const specs = byFile.get(target.file) ?? [];
            specs.push(
              localName ? `${target.local} as ${localName}` : target.local,
            );
            byFile.set(target.file, specs);
          }
          if (byFile.size === 0) {
            if (typeOnly.length === 0) return full;
            changed = true;
            return `import type { ${typeOnly.join(", ")} } from "@mantine/core";`;
          }
          changed = true;
          const lines: string[] = [];
          for (const [file, specs] of byFile) {
            lines.push(
              `import { ${specs.join(", ")} } from "${MANTINE_VIRTUAL_PREFIX}${file.replace(/^\.\//, "")}";`,
            );
          }
          if (typeOnly.length > 0) {
            lines.push(
              `import type { ${typeOnly.join(", ")} } from "@mantine/core";`,
            );
          }
          return lines.join("\n");
        },
      );
      return changed ? { code: next, map: null } : null;
    },
  };
}

function compressStaticCopyPlugin(): PluginOption {
  return {
    name: "compress-static-copy",
    apply: "build" as const,
    async closeBundle() {
      const distDir = path.resolve(__dirname, "dist");

      // The plugin's include list skips .wasm and viteStaticCopy output never
      // reaches it, so the walk has to cover the rest of dist. HTML, sitemap.xml
      // and robots.txt stay with the prerender hook, which rewrites them in a
      // concurrent closeBundle.
      const files: string[] = [];
      const walk = async (dir: string) => {
        let entries;
        try {
          entries = await fs.readdir(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          const p = path.join(dir, entry.name);
          if (entry.isDirectory()) await walk(p);
          else if (
            !entry.name.endsWith(".html") &&
            entry.name !== "sitemap.xml" &&
            entry.name !== "robots.txt"
          )
            files.push(p);
        }
      };

      await walk(distDir);

      await compressFiles(files, distDir);

      // The TTFs are only ever requested through the backend, which serves the
      // .br/.gz siblings and falls back to its own classpath copy of the raw
      // file. Shipping the raw set in dist would duplicate ~100 MB for nothing.
      // Kept: NotoSans-Regular.ttf, which the text editor's Unicode fallback
      // fetches directly, and the viewer's Latin fallback faces
      // (services/pdfiumFontFallback.ts). Static hosts have no classpath to
      // fall back to.
      const keptFonts =
        /^(NotoSans-Regular|Liberation(Sans|Serif|Mono)-(Regular|Bold|Italic|BoldItalic)|DejaVuSans(-Bold|-Oblique|-BoldOblique)?)\.ttf$/;
      const fontsDir = path.join(distDir, "fonts");
      const fontEntries = await fs.readdir(fontsDir).catch(() => []);
      await Promise.all(
        fontEntries
          .filter((name) => name.endsWith(".ttf") && !keptFonts.test(name))
          .map((name) => fs.rm(path.join(fontsDir, name), { force: true })),
      );
    },
  };
}

// Bake per-route Open Graph / Twitter Card tags into static HTML at build time.
//
// The SPA sets these client-side for real browsers, but link-unfurling crawlers
// (Slack, Facebook, X, LinkedIn, iMessage, ...) do not run JavaScript. Prerendering
// flat per-route files (e.g. dist/compress.html) means every static host - Cloudflare
// Pages, Docker's bundled static dir, desktop - serves correct previews with NO
// server-side rendering. Cloudflare Pages serves `compress.html` at `/compress`
// automatically (clean URLs), and the Spring backend serves the same file.
//
// Absolute URLs (best for Facebook/X) are used when the deploy origin is known:
// VITE_OG_BASE_URL (custom domain) or CF_PAGES_URL (set automatically by Cloudflare
// Pages). Otherwise URLs stay root-relative, which still resolves against whatever
// origin serves the page (correct for self-hosted Docker). Indexing signals
// (canonical, JSON-LD, sitemap) need VITE_OG_BASE_URL specifically - see below.
// Logic lives in scripts/og-prerender.mjs so it can be unit-tested without a full build.
function prerenderOgPlugin(options: {
  isSaas: boolean;
  precompress: boolean;
  canonicalOrigin: string;
}): PluginOption {
  const { isSaas, precompress, canonicalOrigin } = options;
  // SaaS (stirling.com) prerenders the marketing cards from a dedicated
  // manifest; every other flavour uses the tool-registry manifest.
  const manifestFile = isSaas
    ? "public/og-metadata.saas.json"
    : "public/og-metadata.json";
  return {
    name: "prerender-og",
    apply: "build" as const,
    async closeBundle() {
      const { prerenderOg, buildSitemap, resolveDeployBases } =
        // oxlint-disable-next-line no-restricted-imports -- vite config runs before path aliases resolve, so a relative import is required here
        await import("./scripts/og-prerender.mjs");
      const deployOrigin = process.env.CF_PAGES_URL || "";
      // Absolute deploy base for nested routes' <base href> (matches vite `base`).
      const subpath = (process.env.RUN_SUBPATH || "").replace(/^\/+|\/+$/g, "");
      const baseHref = subpath ? `/${subpath}/` : "/";
      const { ogBase, canonicalBase } = resolveDeployBases({
        canonicalOrigin,
        deployOrigin,
        baseHref,
      });
      if (!canonicalBase && ogBase) {
        console.warn(
          "[prerender-og] VITE_OG_BASE_URL is unset: falling back to CF_PAGES_URL " +
            `(${ogBase}) for social-card URLs only. No canonical links, JSON-LD ` +
            "or sitemap will be emitted - set VITE_OG_BASE_URL to the public " +
            "origin to enable them.",
        );
      }
      let manifest;
      try {
        manifest = JSON.parse(
          await fs.readFile(path.resolve(__dirname, manifestFile), "utf8"),
        );
      } catch {
        console.warn(
          `[prerender-og] ${manifestFile} missing; skipping OG prerender. ` +
            "Run `node scripts/generate-og-metadata.mjs`.",
        );
        return;
      }
      const distDir = path.resolve(__dirname, "dist");
      const count = await prerenderOg({
        distDir,
        manifest,
        ogBase,
        canonicalBase,
        baseHref,
      });
      console.log(
        `[prerender-og] wrote ${count} prerendered route pages` +
          (ogBase
            ? ` (absolute URLs, base=${ogBase})`
            : " (root-relative URLs)"),
      );

      // prerenderOg rewrote index.html, so the bundler's siblings for the
      // original shell are stale.
      await Promise.all(
        ["index.html.br", "index.html.gz"].map((name) =>
          fs.rm(path.join(distDir, name), { force: true }),
        ),
      );

      const lateFiles: string[] = [path.join(distDir, "index.html")];

      // Sitemaps are an indexing instruction, so they need the canonical origin,
      // not just any absolute one. Self-hosted and preview builds skip it.
      const sitemap = buildSitemap(manifest, { canonicalBase });
      if (sitemap) {
        const sitemapPath = path.join(distDir, "sitemap.xml");
        await fs.writeFile(sitemapPath, sitemap);
        lateFiles.push(sitemapPath);
        // Point robots.txt at the sitemap (best-effort; robots.txt may be absent).
        // Static hosts only: packaged builds exclude dist/robots.txt and serve it
        // from RobotsController, gated on system.googlevisibility.
        const robotsPath = path.join(distDir, "robots.txt");
        try {
          let robots = await fs.readFile(robotsPath, "utf8");
          if (!/^\s*Sitemap:/im.test(robots)) {
            robots =
              robots.replace(/\s*$/, "\n") +
              `Sitemap: ${canonicalBase}/sitemap.xml\n`;
            await fs.writeFile(robotsPath, robots);
          }
        } catch {
          // no robots.txt in dist - nothing to link
        }
        console.log(`[prerender-og] wrote sitemap.xml (base=${canonicalBase})`);
      }
      // Rewritten above when the sitemap points at it.
      const robotsPath = path.join(distDir, "robots.txt");
      try {
        await fs.access(robotsPath);
        lateFiles.push(robotsPath);
      } catch {
        // absent
      }
      // These are written here, and closeBundle hooks run concurrently, so the
      // walk in the other plugin cannot compress them reliably.
      const walkHtml = async (dir: string) => {
        let entries;
        try {
          entries = await fs.readdir(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          const p = path.join(dir, entry.name);
          if (entry.isDirectory()) await walkHtml(p);
          else if (entry.name.endsWith(".html") && entry.name !== "index.html")
            lateFiles.push(p);
        }
      };
      await walkHtml(distDir);
      // The HTML, sitemap and robots.txt written above skip the other plugin's
      // walk, so they are compressed here (desktop is embedded and compressed by
      // Tauri). The siblings only serve static hosts: Jetty gzips the Spring
      // responses in memory, so it never reads them.
      if (precompress) {
        await compressFiles(lateFiles, distDir);
      }
    },
  };
}

/**
 * OG preview cards are ~14 MB of PNGs used only for social metadata on the
 * hosted site. Tauri embeds `dist/` verbatim, so desktop builds must not ship
 * them. Vite copies `public/` before the bundle closes; remove the directory
 * afterwards so every desktop output (including `--outDir dist-desktop`)
 * stays clean.
 */
function removeDesktopOgImagesPlugin(): PluginOption {
  let outDir = "dist";
  return {
    name: "remove-desktop-og-images",
    apply: "build",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    async closeBundle() {
      await fs.rm(path.resolve(__dirname, outDir, "og_images"), {
        recursive: true,
        force: true,
      });
    },
  };
}

/**
 * When the app is served under a subpath (RUN_SUBPATH → base like "/app/"), Vite
 * serves index.html at "/app/" and redirects "/" → the base, but a bare "/app"
 * (no trailing slash) 404s. This middleware redirects "/app" → "/app/" so either
 * form loads the app in dev and `vite preview`. Query strings are preserved.
 */
function subpathBareRedirectPlugin(subpath: string): PluginOption {
  const bare = `/${subpath}`;
  const withSlash = `${bare}/`;
  const redirect: Connect.NextHandleFunction = (req, res, next) => {
    const url = req.url ?? "";
    const q = url.indexOf("?");
    const pathname = q === -1 ? url : url.slice(0, q);
    if (pathname === bare) {
      res.statusCode = 301;
      res.setHeader("Location", withSlash + (q === -1 ? "" : url.slice(q)));
      res.end();
      return;
    }
    next();
  };
  return {
    name: "subpath-bare-redirect",
    configureServer(server) {
      server.middlewares.use(redirect);
    },
    configurePreviewServer(server) {
      server.middlewares.use(redirect);
    },
  };
}

// NOTE: cloud/ is a SHARED layer, not a runnable build flavor — it's compiled
// into the saas and desktop builds. It has no entry here and no vite tsconfig;
// it is only typechecked standalone via src/editor/cloud/tsconfig.json
// (task frontend:typecheck:cloud) to prove it carries no saas/desktop-only deps.
const VALID_MODES = ["core", "proprietary", "saas", "desktop"] as const;
type BuildMode = (typeof VALID_MODES)[number];

const TSCONFIG_MAP: Record<BuildMode, string> = {
  core: "./tsconfig.core.vite.json",
  proprietary: "./tsconfig.proprietary.vite.json",
  saas: "./tsconfig.saas.vite.json",
  desktop: "./tsconfig.desktop.vite.json",
};

export default defineConfig(async ({ mode, command }) => {
  // Dev-only browser-tab label (worktree folder basename) surfaced by the
  // top-level dev tasks so concurrent worktrees have distinguishable tabs.
  // Only injected during `vite` (dev serve) — never baked into a production
  // build — and carries only the folder name, no path/host/user info.
  const devWorktreeLabel =
    command === "serve" ? (process.env.STIRLING_DEV_LABEL ?? "") : "";
  // Relative to this config, not process.cwd(), so .env* load wherever vite is run from.
  const env = loadEnv(mode, import.meta.dirname, "");

  // Effective mode: --mode > STIRLING_FLAVOR > ENABLE_SAAS > DISABLE_ADDITIONAL_FEATURES > proprietary.
  const explicitMode = (VALID_MODES as readonly string[]).includes(mode)
    ? (mode as BuildMode)
    : null;
  const flavor = (process.env.STIRLING_FLAVOR ?? "").toLowerCase();
  const flavorMode: BuildMode | null =
    flavor === "core" || flavor === "proprietary" || flavor === "saas"
      ? flavor
      : null;
  const effectiveMode: BuildMode =
    explicitMode ??
    flavorMode ??
    (process.env.ENABLE_SAAS === "true"
      ? "saas"
      : process.env.DISABLE_ADDITIONAL_FEATURES === "true"
        ? "core"
        : "proprietary");

  const tsconfigProject = TSCONFIG_MAP[effectiveMode];

  // Subpath the app is served under (base becomes "/<runSubpath>/"). Empty = root.
  const runSubpath = (env.RUN_SUBPATH || "").replace(/^\/+|\/+$/g, "");

  // Backend proxy target: default localhost:8080. Override via BACKEND_URL env var
  // so the top-level dev launcher can wire a dynamically-assigned backend port.
  const backendUrl = process.env.BACKEND_URL || "http://localhost:8080";
  // The backend usually boots after the frontend, and until it does Vite prints
  // the full AggregateError stack for every proxied request. Report the outage
  // once instead; any other proxy failure still logs normally.
  const logger = createLogger();
  const logError = logger.error;
  let reportedBackendDown = false;
  logger.error = (msg, options) => {
    const code = (options?.error as NodeJS.ErrnoException | undefined)?.code;
    if (
      command === "serve" &&
      msg.includes("http proxy error") &&
      code === "ECONNREFUSED"
    ) {
      if (!reportedBackendDown) {
        reportedBackendDown = true;
        logger.warn(
          `backend unreachable at ${backendUrl}; suppressing proxy connection errors until it starts`,
        );
      }
      return;
    }
    logError(msg, options);
  };
  // Allow host header checks to be configured via env so LAN/reverse-proxy
  // dev setups don't require editing this file for each machine.
  const allowedHostsRaw =
    process.env.FRONTEND_ALLOWED_HOSTS || env.FRONTEND_ALLOWED_HOSTS || "";
  const allowedHosts = allowedHostsRaw
    .split(",")
    .map((host) => host.trim())
    .filter(Boolean);
  const backendProxy = {
    target: backendUrl,
    changeOrigin: true,
    secure: false,
    xfwd: true,
  };

  // Shared between `vite` (dev) and `vite preview` (production-build serve, used
  // in CI/E2E) so the live test suite still resolves /api → :8080. /fonts is
  // deliberately absent: the stubbed suite runs backend-free and proxying font
  // requests would turn a static 404 into a connection error.
  const backendProxyConfig =
    effectiveMode === "desktop"
      ? undefined
      : {
          "/api": backendProxy,
          "/oauth2": backendProxy,
          "/saml2": backendProxy,
          "/login/oauth2": backendProxy,
          "/login/saml2": backendProxy,
          "/swagger-ui": backendProxy,
          "/v1/api-docs": backendProxy,
        };

  return {
    customLogger: logger,
    // Per-mode: the default is one shared node_modules/.vite, so two dev servers in
    // different modes re-optimize over each other and the browser 504s on a stale dep
    // hash. Anchored to frontend/ because a relative path resolves against the vite
    // root (frontend/) and would create a second node_modules there.
    cacheDir: resolve(
      import.meta.dirname,
      "node_modules",
      `.vite-${effectiveMode}`,
    ),
    resolve: {
      // Linked workspace dependencies must share the renderer's React instance.
      dedupe: ["react", "react-dom"],
    },
    define: {
      __DEV_WORKTREE_LABEL__: JSON.stringify(devWorktreeLabel),
    },
    plugins: [
      editorUiDeepImportsPlugin(),
      mantineDeepImportsPlugin(),
      embedpdfEnginesPlugin(),
      iconSvgr(),
      react(),
      ...(runSubpath ? [subpathBareRedirectPlugin(runSubpath)] : []),
      tsconfigPaths({
        projects: [tsconfigProject],
      }),
      // Desktop/mobile output is embedded in the Tauri binary, which brotli-
      // compresses every asset itself and never negotiates encodings, so the
      // .br/.gz siblings would only add their full size (tens of MB) to the
      // bundle. Web flavours keep both encodings for the HTTP server.
      ...(effectiveMode === "desktop"
        ? []
        : [
            compression({
              threshold: 1024,
              exclude: [COMPRESSION_EXCLUDE_REGEX],
              algorithms: [
                defineAlgorithm("gzip", { level: 9 }),
                defineAlgorithm("brotliCompress", {
                  params: {
                    [constants.BROTLI_PARAM_QUALITY]: 11,
                  },
                }),
              ],
            }),
          ]),
      // ANALYZE=true emits dist/stats.json; the visualizer is ESM-only, hence
      // the dynamic import.
      ...(process.env.ANALYZE === "true"
        ? [
            (await import("rollup-plugin-visualizer")).visualizer({
              filename: "dist/stats.json",
              template: "raw-data",
              gzipSize: true,
              brotliSize: true,
              emitFile: false,
            }) as PluginOption,
          ]
        : []),
      viteStaticCopy({
        targets: [
          {
            // pdfjs-dist CMap data for CJK / non-latin glyph mapping. Required
            // when rendering PDFs inside workers where the default DOM fetch paths
            // aren't available.
            src: "node_modules/pdfjs-dist/cmaps/*",
            dest: "pdfjs/cmaps",
          },
          {
            // pdfjs-dist standard font data (Helvetica/Times/etc.) needed so
            // workers can substitute non-embedded base 14 fonts without DOM access.
            src: "node_modules/pdfjs-dist/standard_fonts/*",
            dest: "pdfjs/standard_fonts",
          },
          {
            // Brand assets live in core; the editor serves them by URL, so
            // copy the set to the /modern-logo path its manifest, index.html
            // and useLogoAssets resolve against.
            src: "src/editor/core/assets/brand/modern-logo/*",
            dest: "modern-logo",
          },
          // The web compression pass writes the .br/.gz siblings the backend
          // JAR serves from classpath:/static/fonts/. Desktop keeps the whole
          // set in its bundle: PDFium loads these with a blocking request from
          // every new viewer worker, and fetching them from the bundled
          // backend held text back for seconds on each opened file.
          {
            src: "../app/core/src/main/resources/static/fonts/*.ttf",
            dest: "fonts",
          },
        ],
      }),
      ...(effectiveMode === "desktop"
        ? [removeDesktopOgImagesPlugin()]
        : [compressStaticCopyPlugin()]),
      prerenderOgPlugin({
        isSaas: effectiveMode === "saas",
        precompress: effectiveMode !== "desktop",
        canonicalOrigin: env.VITE_OG_BASE_URL || "",
      }),
    ],
    // Worker bundles are a separate Rollup pass and do NOT inherit `plugins`,
    // so without this `@editor/*` resolves in the app and fails in a worker.
    worker: {
      // The render worker loads the engine's font fallback, which needs the patch too.
      plugins: () => [
        embedpdfEnginesPlugin(),
        tsconfigPaths({ projects: [tsconfigProject] }),
      ],
      // Worker sub-builds do not inherit the main build's output options, so
      // without this a worker asset referenced from inside a worker is emitted
      // as .mjs again (see mjsToJsAssetFileNames above).
      rollupOptions: {
        output: {
          assetFileNames: mjsToJsAssetFileNames,
        },
      },
    },
    server: {
      host: true,
      allowedHosts: allowedHosts.length > 0 ? allowedHosts : undefined,
      // make sure this port matches the devUrl port in tauri.conf.json file
      port: 5173,
      // Tauri expects a fixed port, fail if that port is not available
      strictPort: true,
      watch: {
        // tell vite to ignore watching `src-tauri`
        ignored: ["**/src-tauri/**"],
      },
      // Only use proxy in web mode - Tauri handles backend connections directly
      proxy: backendProxyConfig,
    },
    preview: {
      host: true,
      port: 5173,
      strictPort: true,
      proxy: backendProxyConfig,
    },
    build: {
      target: "esnext",
      modulePreload: {
        // Lazy chunks can import the entry again. An upfront link lets Vite reuse
        // its preload instead of fetching an already-running module in WebKit.
        resolveDependencies: (filename, deps, { hostType }) =>
          hostType === "html" ? [filename, ...deps] : deps,
      },
      // The real precompression runs below, so Vite's gzip measurement is
      // wasted CI time.
      reportCompressedSize: false,
      // Minifies better than esbuild for this esnext target.
      cssMinify: "lightningcss" as const,
      rollupOptions: {
        input: {
          index: path.resolve(__dirname, "index.html"),
          "msal-redirect": path.resolve(__dirname, "msal-redirect.html"),
        },
        output: {
          assetFileNames: mjsToJsAssetFileNames,
          onlyExplicitManualChunks: true,
          manualChunks(id: string, meta: ManualChunkMeta) {
            if (id.includes("material-symbols-icons.json"))
              return "vendor-iconset";
            // An asset URL import compiles to a single string. Filed by package
            // name it joins that package's vendor chunk, and its importer then
            // loads the whole chunk: the startup WASM warm-up imports pdfium's
            // URL, which would pull all of embedpdf into the initial load.
            if (id.includes("?url")) return undefined;
            // Left to Rollup, this lands in the first dynamic-importing vendor
            // chunk and the entry then statically imports that whole chunk.
            if (id.includes("vite/preload-helper")) return "vendor-preload";
            if (toolOperationConfigModules(meta).has(id))
              return "tool-operation-configs";

            const pkg = packageNameOf(id);
            if (!pkg) return undefined;

            if (pkg === "pdfjs-dist") return "vendor-pdfjs";
            // Only the lazily opened viewer needs the engine and plugins, so
            // they share one chunk loaded with it and stay off app startup.
            if (pkg === "@embedpdf/engines") return "vendor-embedpdf";
            if (pkg === "@embedpdf/pdfium") return "vendor-pdfium";
            if (inScope(pkg, "@embedpdf")) return "vendor-embedpdf";
            // Without its own chunk the portal's static import drags the
            // markdown pipeline into vendor-ui, which the editor preloads.
            if (isMarkdownPackage(pkg)) return "vendor-markdown";
            // Splitting these out keeps icon changes from invalidating all of
            // vendor-ui.
            if (pkg === "@mui/icons-material") return "vendor-mui-icons";
            if (pkg === "@iconify/react") return "vendor-iconify";
            // React's runtime packages are mutually circular: splitting them
            // breaks module init order at runtime. Only startup modules land
            // in vendor-ui; UI kits (Mantine, MUI, Emotion, Iconify) and
            // third-party React libraries stay with the chunks that import
            // them, so a component only one lazy screen uses is not preloaded.
            if (
              pkg === "react" ||
              pkg === "react-dom" ||
              pkg === "scheduler" ||
              pkg === "react-router" ||
              pkg === "react-i18next" ||
              pkg === "html-parse-stringify" ||
              pkg === "use-sync-external-store"
            ) {
              return startupModules(meta).has(id) ? "vendor-ui" : undefined;
            }
            if (inScope(pkg, "@supabase")) return "vendor-supabase";
            if (pkg === "posthog-js" || inScope(pkg, "@posthog"))
              return "vendor-posthog";
            if (pkg === "@cantoo/pdf-lib" || pkg === "pdf-lib")
              return "vendor-pdflib";
            if (
              pkg === "recharts" ||
              pkg === "d3" ||
              pkg.startsWith("d3-") ||
              pkg === "decimal.js"
            ) {
              return "vendor-charts";
            }
            if (pkg === "jszip" || pkg === "pako") return "vendor-zip";
            if (pkg.includes("i18next")) return "vendor-i18n";
          },
        },
      },
    },
    optimizeDeps: {
      // Both load a .wasm beside their module via import.meta.url, which pre-bundling would break.
      exclude: ["@embedpdf/pdfium", "harfbuzzjs"],
    },
    // base: "./" produces relative asset URLs which work when dist/ is served
    // at any path (e.g. Spring Boot bundling the frontend at /). But under
    // `vite preview` for deep SPA routes (e.g. /workflow/sign/<token>), the
    // browser resolves ./assets/X.js relative to the current path → 404, then
    // SPA fallback returns index.html as text/html and React never mounts.
    // VITE_BUILD_FOR_PREVIEW=1 (set by the CI playwright steps) overrides to
    // an absolute base so deep-route asset paths resolve to /assets/...
    // Trailing slash required: it becomes `<base href>`, and browsers resolve
    // relative URLs (manifest.json, favicon) against the base's *directory*.
    // Desktop always serves dist at the webview root, and its windows reload
    // nested routes (/processor/..., /settings/...), so it takes the absolute
    // base too: with "./" those reloads fetch assets and locales from under the
    // route and render blank.
    base: runSubpath
      ? `/${runSubpath}/`
      : process.env.VITE_BUILD_FOR_PREVIEW === "1" ||
          effectiveMode === "desktop"
        ? "/"
        : "./",
  };
});
