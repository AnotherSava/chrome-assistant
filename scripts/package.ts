import { execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { BGA_ORIGIN } from "../packages/site-gmail/src/bga-origin.js";

const root = process.cwd();
const siteDir = path.join(root, "packages/site-gmail");
const manifest = JSON.parse(fs.readFileSync(path.join(siteDir, "manifest.json"), "utf-8"));
const version: string = manifest.version;

console.log(`Building Gmail extension v${version}...`);
execSync("npm run build", { stdio: "inherit" });

const { default: JSZip } = await import("jszip");
const zip = new JSZip();

function addFile(filePath: string, zipPath?: string): void {
  const full = path.join(root, filePath);
  zip.file((zipPath ?? filePath).replace(/\\/g, "/"), fs.readFileSync(full));
}

function addDir(dirPath: string, zipPrefix?: string, exclude?: (name: string) => boolean): void {
  const full = path.join(root, dirPath);
  if (!fs.existsSync(full)) return;
  for (const entry of fs.readdirSync(full, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const rel = path.join(entry.parentPath ?? entry.path, entry.name);
    const relFromRoot = path.relative(root, rel);
    if (exclude && exclude(relFromRoot)) continue;
    const zipPath = zipPrefix ? path.relative(path.join(root, dirPath), rel) : relFromRoot;
    const finalPath = zipPrefix ? path.join(zipPrefix, zipPath) : relFromRoot;
    zip.file(finalPath.replace(/\\/g, "/"), fs.readFileSync(rel));
  }
}

// Strip the top-level "key" field — used locally to pin the unpacked extension ID
// to match the registered OAuth client, but the Chrome Web Store rejects uploads
// that include it.
const packagedManifest = { ...manifest };
delete packagedManifest.key;

// The unpacked build holds boardgamearena.com access from the start, since its BGA turn cleanup is on
// by default. In the store build the cleanup is off and the setting asks for access when turned on;
// a required permission would also disable the extension for its users until they accept it.
if (!manifest.host_permissions.includes(BGA_ORIGIN)) throw new Error(`manifest.json has no ${BGA_ORIGIN} in host_permissions to make optional`);
packagedManifest.host_permissions = manifest.host_permissions.filter((origin: string) => origin !== BGA_ORIGIN);
packagedManifest.optional_host_permissions = [...manifest.optional_host_permissions, BGA_ORIGIN];
zip.file("manifest.json", JSON.stringify(packagedManifest, null, 2) + "\n");
addDir("packages/site-gmail/dist", "dist", (name) => name.endsWith(".map"));

const outName = `gmail-assistant-${version}.zip`;
const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 9 } });
fs.writeFileSync(path.join(root, outName), buffer);

const sizeMB = (buffer.length / 1024 / 1024).toFixed(1);
console.log(`Created ${outName} (${sizeMB} MB)`);
