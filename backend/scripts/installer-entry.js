import { execFileSync, spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import readline from "readline";
import sea from "node:sea";

function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise(resolve => {
    rl.question(question, answer => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

function getDefaultInstallDir() {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(localAppData, "AI-NewsHub");
}

function createShortcuts(installDir) {
  const psScript = `
$ws = New-Object -ComObject WScript.Shell
$desktop = [Environment]::GetFolderPath('Desktop')
$s1 = $ws.CreateShortcut((Join-Path $desktop 'AI NewsHub.lnk'))
$s1.TargetPath = '${path.join(installDir, "AI-NewsHub.exe").replaceAll("'", "''")}'
$s1.Arguments = '--open'
$s1.WorkingDirectory = '${installDir.replaceAll("'", "''")}'
$s1.Save()

$startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'AI NewsHub'
New-Item -ItemType Directory -Force -Path $startMenu | Out-Null
$s2 = $ws.CreateShortcut((Join-Path $startMenu 'AI NewsHub.lnk'))
$s2.TargetPath = '${path.join(installDir, "AI-NewsHub.exe").replaceAll("'", "''")}'
$s2.Arguments = '--open'
$s2.WorkingDirectory = '${installDir.replaceAll("'", "''")}'
$s2.Save()

$s3 = $ws.CreateShortcut((Join-Path $startMenu 'Uninstall AI NewsHub.lnk'))
$s3.TargetPath = '${path.join(installDir, "uninstall.bat").replaceAll("'", "''")}'
$s3.WorkingDirectory = '${installDir.replaceAll("'", "''")}'
$s3.Save()
`;
  execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psScript], {
    stdio: "inherit"
  });
}

async function main() {
  const args = process.argv.slice(2);
  const silent = args.includes("--silent") || args.includes("-y");
  const dirArg = args.find(a => a.startsWith("--dir="));
  const installDir = dirArg ? path.resolve(dirArg.slice(6)) : getDefaultInstallDir();

  console.log("==========================================");
  console.log("   AI NewsHub v2.0.0 Windows Installer");
  console.log("==========================================");
  console.log(`Target folder: ${installDir}\n`);

  if (!silent) {
    const confirm = await ask("Proceed with installation? [Y/n]: ");
    if (confirm && !/^y(es)?$/i.test(confirm)) {
      console.log("Installation cancelled.");
      process.exit(0);
    }
  }

  const assetBuffer = Buffer.from(sea.getRawAsset("payload.zip"));
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-newshub-setup-"));
  const tempZip = path.join(tempDir, "payload.zip");

  try {
    fs.writeFileSync(tempZip, assetBuffer);
    fs.mkdirSync(installDir, { recursive: true });

    const existingEnvPath = path.join(installDir, ".env");
    const hadEnv = fs.existsSync(existingEnvPath);
    const savedEnv = hadEnv ? fs.readFileSync(existingEnvPath, "utf8") : "";

    execFileSync("tar.exe", ["-xf", tempZip, "-C", installDir], { stdio: "inherit" });

    if (hadEnv) {
      fs.writeFileSync(existingEnvPath, savedEnv, "utf8");
    }

    createShortcuts(installDir);

    console.log("\nInstallation complete!");
    console.log(`Installed to: ${installDir}`);
    console.log("Created Desktop and Start Menu shortcuts.");
    console.log("Ensure MongoDB is running at mongodb://127.0.0.1:27017 before launching.");

    if (!silent) {
      const launch = await ask("\nLaunch AI NewsHub now? [Y/n]: ");
      if (!launch || /^y(es)?$/i.test(launch)) {
        const child = spawn(path.join(installDir, "AI-NewsHub.exe"), ["--open"], {
          cwd: installDir,
          detached: true,
          stdio: "ignore"
        });
        child.unref();
      }
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch(err => {
  console.error("Installer failed:", err.message);
  process.exit(1);
});
