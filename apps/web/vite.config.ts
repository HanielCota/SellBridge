import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/**
 * Tesseract fetches its language model as `<directory>/por.traineddata.gz`, so the file needs a
 * fixed name instead of a hashed asset. The directory carries the data package version.
 */
const OCR_MODEL_DIRECTORY = "ocr/por-1.0.0";
const OCR_MODEL_FILE = "por.traineddata.gz";
const CLIENT_ENTRY_BUDGET_BYTES = 335 * 1024;

/** Give the bundler a separate module per generated glyph, so route-only icons stay on routes. */
function splitSolarGlyphs(): Plugin {
  const prefix = "virtual:sellbridge-solar/";
  const glyphs = new Map<string, string>();
  return {
    name: "sellbridge-split-solar-glyphs",
    apply: "build",
    enforce: "pre",
    transform(code, id) {
      if (!id.endsWith("/src/components/icons/solar.ts")) return null;
      const exports = Array.from(
        code.matchAll(/^export const (\w+): IconData = (\{\r?\n[\s\S]*?^\};)/gm),
        ([, name, declaration]) => {
          const moduleId = prefix + name;
          glyphs.set(moduleId, `export const ${name} = ${declaration}`);
          return `export { ${name} } from "${moduleId}";`;
        },
      );
      if (exports.length === 0) this.error("No glyphs found in the generated Solar icon file.");
      return { code: exports.join("\n"), map: null };
    },
    resolveId(id) {
      return id.startsWith(prefix) ? "\0" + id : null;
    },
    load(id) {
      return id.startsWith("\0" + prefix) ? (glyphs.get(id.slice(1)) ?? null) : null;
    },
  };
}

/** Count startup JavaScript and its static imports together, regardless of how chunks are split. */
function clientEntryBudget(): Plugin {
  return {
    name: "sellbridge-client-entry-budget",
    enforce: "post",
    async writeBundle({ dir }, bundle) {
      if (this.environment.name !== "client") return;
      if (dir === undefined) this.error("The browser build did not emit an output directory.");
      const pending = new Set(
        Object.values(bundle).flatMap((item) =>
          item.type === "chunk" && item.isEntry ? [item.fileName] : [],
        ),
      );
      if (pending.size === 0) this.error("The browser build emitted no entry chunk.");
      let bytes = 0;
      for (const filename of pending) {
        const chunk = bundle[filename];
        if (chunk?.type !== "chunk") continue;
        bytes += gzipSync(await readFile(join(dir, filename))).length;
        for (const dependency of chunk.imports) pending.add(dependency);
      }
      const report = `Browser entry and static imports: ${bytes} gzip bytes (limit ${CLIENT_ENTRY_BUDGET_BYTES}).`;
      if (bytes > CLIENT_ENTRY_BUDGET_BYTES) this.error(report);
      this.info(report);
    },
  };
}

/** Serves the Portuguese OCR model from its npm package in dev and copies it into the build. */
function ocrModel(): Plugin {
  const source = createRequire(import.meta.url).resolve(
    `@tesseract.js-data/por/4.0.0_best_int/${OCR_MODEL_FILE}`,
  );
  return {
    name: "sellbridge-ocr-model",
    configureServer(server) {
      server.middlewares.use(
        `/${OCR_MODEL_DIRECTORY}/${OCR_MODEL_FILE}`,
        async (_request, response) => {
          response.setHeader("content-type", "application/octet-stream");
          response.end(await readFile(source));
        },
      );
    },
    async generateBundle() {
      if (this.environment.name !== "client") return;
      this.emitFile({
        type: "asset",
        fileName: `${OCR_MODEL_DIRECTORY}/${OCR_MODEL_FILE}`,
        source: await readFile(source),
      });
    },
  };
}

export default defineConfig({
  define: {
    "import.meta.env.VITE_BUILD_ID": JSON.stringify(
      process.env.VITE_BUILD_ID ?? process.env.SOURCE_COMMIT ?? "development",
    ),
    // One value for the browser and the server bundles: open pages tell a newer deploy apart
    // from an older server still answering during a rolling deploy.
    "import.meta.env.VITE_BUILT_AT": JSON.stringify(new Date().toISOString()),
    "import.meta.env.VITE_OCR_MODEL_DIRECTORY": JSON.stringify(`/${OCR_MODEL_DIRECTORY}`),
  },
  server: {
    port: 3000,
  },
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [
    splitSolarGlyphs(),
    clientEntryBudget(),
    tailwindcss(),
    tanstackStart({
      router: {
        codeSplittingOptions: {
          // Load each page's queries with its loader instead of importing every feature at boot.
          defaultBehavior: [
            ["loader"],
            ["component"],
            ["pendingComponent"],
            ["errorComponent"],
            ["notFoundComponent"],
          ],
        },
      },
    }),
    viteReact(),
    ocrModel(),
  ],
});
