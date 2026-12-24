import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const backendDir = path.resolve(__dirname, "..");

const SECRET_PATTERNS = [
  { name: "AWS Access Key", rx: /AKIA[0-9A-Z]{16}/ },
  { name: "OpenAI Secret Key", rx: /sk-[a-zA-Z0-9]{32,}/ },
  { name: "GitHub PAT", rx: /ghp_[a-zA-Z0-9]{30,}/ },
  { name: "Private Key Block", rx: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "Anthropic Key", rx: /sk-ant-[a-zA-Z0-9-]{20,}/ }
];

function walkFiles(dir, ignoreDirs = new Set(["node_modules", ".git", "installer", "backups"])) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignoreDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, ignoreDirs));
    else out.push(full);
  }
  return out;
}

function main() {
  const pkg = JSON.parse(fs.readFileSync(path.join(backendDir, "package.json"), "utf8"));
  const deps = Object.entries(pkg.dependencies || {});
  const issues = [];

  for (const [name, version] of deps) {
    if (version === "*" || version === "latest") {
      issues.push(`Unpinned dependency version: ${name}@${version}`);
    }
  }

  const files = walkFiles(repoRoot);
  for (const file of files) {
    if (/\.(png|jpg|jpeg|webp|ico|exe|zip|lock)$/i.test(file)) continue;
    if (file.endsWith(".env.example") || file.endsWith("check-dependencies.js")) continue;
    let content = "";
    try {
      content = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    for (const pat of SECRET_PATTERNS) {
      if (pat.rx.test(content)) {
        issues.push(`Potential secret (${pat.name}) detected in ${path.relative(repoRoot, file)}`);
      }
    }
  }

  console.log(`Checked ${deps.length} dependencies and scanned ${files.length} repository files.`);
  if (issues.length > 0) {
    console.error("Security dependency/secret check failed:");
    for (const issue of issues) console.error(" -", issue);
    process.exit(1);
  }
  console.log("Dependency & secret hygiene check passed.");
}

main();
