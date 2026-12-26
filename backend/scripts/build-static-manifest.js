import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "../../frontend");
const distDir = path.join(frontendDir, "dist-assets");

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "dist-assets") continue;
      walk(full, out);
    } else if (/\.(?:css|js|svg|png|webp)$/i.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

export function buildStaticAssetManifest() {
  fs.mkdirSync(distDir, { recursive: true });
  const manifest = {};
  const targets = [
    path.join(frontendDir, "css"),
    path.join(frontendDir, "js"),
    path.join(frontendDir, "icons")
  ].filter(d => fs.existsSync(d));

  for (const base of targets) {
    for (const filePath of walk(base)) {
      const content = fs.readFileSync(filePath);
      const hash = crypto.createHash("sha256").update(content).digest("hex").slice(0, 8);
      const relWebPath = `/${path.relative(frontendDir, filePath).replaceAll("\\", "/")}`;
      const ext = path.extname(filePath);
      const stem = path.basename(filePath, ext);
      const subDir = path.dirname(path.relative(frontendDir, filePath));
      const hashedRel = path.join(subDir, `${stem}.${hash}${ext}`).replaceAll("\\", "/");
      const outPath = path.join(distDir, hashedRel);

      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, content);
      manifest[relWebPath] = `/dist-assets/${hashedRel}`;
    }
  }

  const manifestPath = path.join(frontendDir, "asset-manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify({ generatedAt: new Date().toISOString(), assets: manifest }, null, 2));
  return { count: Object.keys(manifest).length, manifestPath };
}

const isDirectRun = process.argv[1] && process.argv[1].endsWith("build-static-manifest.js");
if (isDirectRun) {
  const res = buildStaticAssetManifest();
  console.log(`Built hashed asset manifest (${res.count} assets) -> ${res.manifestPath}`);
}
