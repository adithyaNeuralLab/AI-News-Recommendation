import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(__dirname, "..");
const projectRoot = path.resolve(backendDir, "..");
const frontendDir = path.join(projectRoot, "frontend");
const buildDir = path.join(projectRoot, ".build-sea");
const installerDir = path.join(projectRoot, "installer");
const portableDir = path.join(installerDir, "AI-NewsHub-Portable");

function ensureCleanDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function run(cmd, args, cwd = backendDir) {
  console.log(`> ${cmd} ${args.join(" ")}`);
  execFileSync(cmd, args, { cwd, stdio: "inherit" });
}

function main() {
  ensureCleanDir(buildDir);
  ensureCleanDir(installerDir);
  fs.mkdirSync(portableDir, { recursive: true });

  const bundlePath = path.join(buildDir, "server.cjs");
  const seaConfigPath = path.join(buildDir, "sea-config.json");
  const blobPath = path.join(buildDir, "sea-prep.blob");
  const exePath = path.join(portableDir, "AI-NewsHub.exe");

  // 1. Bundle Express + Mongoose server into a single CJS file
  const esbuildScript = path.join(backendDir, "node_modules", "esbuild", "bin", "esbuild");
  run(process.execPath, [
    esbuildScript,
    path.join(backendDir, "server.js"),
    "--bundle",
    "--platform=node",
    "--target=node22",
    "--format=cjs",
    `--outfile=${bundlePath}`
  ]);

  // 2. Build Node.js Single Executable Application (SEA) blob
  fs.writeFileSync(
    seaConfigPath,
    JSON.stringify(
      {
        main: bundlePath,
        output: blobPath,
        disableExperimentalSEAWarning: true
      },
      null,
      2
    )
  );
  run(process.execPath, ["--experimental-sea-config", seaConfigPath]);

  // 3. Copy Node binary and inject SEA blob via postject
  fs.copyFileSync(process.execPath, exePath);

  const postjectScript = path.join(backendDir, "node_modules", "postject", "dist", "cli.js");
  run(process.execPath, [
    postjectScript,
    exePath,
    "NODE_SEA_BLOB",
    blobPath,
    "--sentinel-fuse",
    "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2"
  ]);

  // 4. Populate portable folder with frontend, default .env, and install/uninstall scripts
  copyDirRecursive(frontendDir, path.join(portableDir, "frontend"));
  fs.copyFileSync(
    path.join(backendDir, ".env.example"),
    path.join(portableDir, ".env.example")
  );
  fs.copyFileSync(
    path.join(backendDir, ".env.example"),
    path.join(portableDir, ".env")
  );

  const installBat = `@echo off
setlocal
set "APP_DIR=%LOCALAPPDATA%\\AI-NewsHub"
echo Installing AI NewsHub to "%APP_DIR%"...
if not exist "%APP_DIR%" mkdir "%APP_DIR%"
xcopy /E /I /Y "%~dp0frontend" "%APP_DIR%\\frontend" >nul
copy /Y "%~dp0AI-NewsHub.exe" "%APP_DIR%\\AI-NewsHub.exe" >nul
copy /Y "%~dp0.env.example" "%APP_DIR%\\.env.example" >nul
if not exist "%APP_DIR%\\.env" copy /Y "%~dp0.env.example" "%APP_DIR%\\.env" >nul
copy /Y "%~dp0uninstall.bat" "%APP_DIR%\\uninstall.bat" >nul

powershell -NoProfile -ExecutionPolicy Bypass -Command "$ws = New-Object -ComObject WScript.Shell; $desktop = [Environment]::GetFolderPath('Desktop'); $s1 = $ws.CreateShortcut((Join-Path $desktop 'AI NewsHub.lnk')); $s1.TargetPath = '%APP_DIR%\\AI-NewsHub.exe'; $s1.Arguments = '--open'; $s1.WorkingDirectory = '%APP_DIR%'; $s1.Save(); $startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'AI NewsHub'; New-Item -ItemType Directory -Force -Path $startMenu | Out-Null; $s2 = $ws.CreateShortcut((Join-Path $startMenu 'AI NewsHub.lnk')); $s2.TargetPath = '%APP_DIR%\\AI-NewsHub.exe'; $s2.Arguments = '--open'; $s2.WorkingDirectory = '%APP_DIR%'; $s2.Save(); $s3 = $ws.CreateShortcut((Join-Path $startMenu 'Uninstall AI NewsHub.lnk')); $s3.TargetPath = '%APP_DIR%\\uninstall.bat'; $s3.WorkingDirectory = '%APP_DIR%'; $s3.Save()"

echo.
echo Installation complete!
echo Installed folder: %APP_DIR%
echo Shortcut created on Desktop and Start Menu.
echo Make sure MongoDB is running on mongodb://127.0.0.1:27017 before launching AI NewsHub.
pause
`;

  const uninstallBat = `@echo off
setlocal
set "APP_DIR=%LOCALAPPDATA%\\AI-NewsHub"
echo Removing AI NewsHub shortcuts and files...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$desktop = [Environment]::GetFolderPath('Desktop'); Remove-Item -Force (Join-Path $desktop 'AI NewsHub.lnk') -ErrorAction SilentlyContinue; $startMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'AI NewsHub'; Remove-Item -Recurse -Force $startMenu -ErrorAction SilentlyContinue"
cd /d "%TEMP%"
rmdir /S /Q "%APP_DIR%"
echo AI NewsHub uninstalled.
pause
`;

  const launchBat = `@echo off
cd /d "%~dp0"
start "" "%~dp0AI-NewsHub.exe" --open
`;

  const readmeTxt = `AI NewsHub v4.0.0 - Standalone Windows Distribution
====================================================

Prerequisites:
- MongoDB running locally on mongodb://127.0.0.1:27017 (or configure MONGODB_URI in .env)

Quick Start (Portable):
1. Double-click "Launch-AI-NewsHub.bat" (or run "AI-NewsHub.exe --open").
2. Your browser will open http://localhost:5000 automatically.
3. On first launch, MongoDB is auto-seeded with sample users, articles, and interactions.

Full Windows Installation:
- Run "AI-NewsHub-Setup.exe" (in the parent installer folder) OR run "install.bat"
  to install into %LOCALAPPDATA%\\AI-NewsHub with Desktop & Start Menu shortcuts.
`;

  fs.writeFileSync(path.join(portableDir, "install.bat"), installBat, "utf8");
  fs.writeFileSync(path.join(portableDir, "uninstall.bat"), uninstallBat, "utf8");
  fs.writeFileSync(path.join(portableDir, "Launch-AI-NewsHub.bat"), launchBat, "utf8");
  fs.writeFileSync(path.join(portableDir, "README.txt"), readmeTxt, "utf8");

  // 5. Build self-extracting AI-NewsHub-Setup.exe using Node SEA + embedded zip asset
  if (process.platform === "win32") {
    buildSeaSetupExe(portableDir, installerDir, buildDir, esbuildScript, postjectScript);
  }

  fs.rmSync(buildDir, { recursive: true, force: true });
  console.log(`\nStandalone installation folder ready at: ${installerDir}`);
}

function buildSeaSetupExe(portableDir, installerDir, buildDir, esbuildScript, postjectScript) {
  const zipPath = path.join(buildDir, "payload.zip");
  const installerBundle = path.join(buildDir, "installer.cjs");
  const installerSeaCfg = path.join(buildDir, "installer-sea.json");
  const installerBlob = path.join(buildDir, "installer.blob");
  const setupExe = path.join(installerDir, "AI-NewsHub-Setup.exe");

  run("tar.exe", ["-a", "-c", "-f", zipPath, "-C", portableDir, "."]);

  run(process.execPath, [
    esbuildScript,
    path.join(backendDir, "scripts", "installer-entry.js"),
    "--bundle",
    "--platform=node",
    "--target=node22",
    "--format=cjs",
    `--outfile=${installerBundle}`
  ]);

  fs.writeFileSync(
    installerSeaCfg,
    JSON.stringify(
      {
        main: installerBundle,
        output: installerBlob,
        disableExperimentalSEAWarning: true,
        assets: {
          "payload.zip": zipPath
        }
      },
      null,
      2
    )
  );
  run(process.execPath, ["--experimental-sea-config", installerSeaCfg]);

  fs.copyFileSync(process.execPath, setupExe);
  run(process.execPath, [
    postjectScript,
    setupExe,
    "NODE_SEA_BLOB",
    installerBlob,
    "--sentinel-fuse",
    "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2"
  ]);
}

main();
