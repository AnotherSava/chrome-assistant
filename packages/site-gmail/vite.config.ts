import { defineConfig, type Plugin } from "vite";
import { resolve } from "path";
import { baseConfig } from "../../vite.config.base.js";

const siteDir = import.meta.dirname!;
const base = baseConfig(siteDir, resolve(siteDir, "../../assets/extension/gmail"));

/** Chrome loads a content script as a classic script, so its bundle must import nothing: fail the build when it would. */
function classicScript(entryName: string): Plugin {
  return {
    name: "classic-script",
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk" || !chunk.isEntry || chunk.name !== entryName) continue;
        const imports = [...chunk.imports, ...chunk.dynamicImports];
        if (imports.length > 0 || chunk.exports.length > 0) this.error(`${entryName} is a content script and must neither import nor export at runtime (use type-only imports); it imports [${imports.join(", ")}] and exports [${chunk.exports.join(", ")}]`);
      }
    },
  };
}

export default defineConfig({
  ...base,
  plugins: [...(base.plugins ?? []), classicScript("gmail-mute-button")],
  build: {
    ...base.build,
    rollupOptions: {
      ...base.build!.rollupOptions,
      input: {
        background: resolve(siteDir, "src/background.ts"),
        sidepanel: resolve(siteDir, "sidepanel.html"),
        "gmail-mute-button": resolve(siteDir, "src/gmail-mute-button.ts"),
      },
    },
  },
});
