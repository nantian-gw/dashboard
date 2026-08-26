#!/usr/bin/env node

import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const standaloneDir = resolve(root, ".next", "standalone");
const serverPath = resolve(standaloneDir, "server.js");

function fail(message) {
  console.error(message);
  process.exit(1);
}

function syncDirectory(source, target) {
  if (!existsSync(source)) {
    fail(`Required standalone asset directory is missing: ${source}. Run npm run build first.`);
  }
  rmSync(target, { recursive: true, force: true });
  mkdirSync(dirname(target), { recursive: true });
  cpSync(source, target, { recursive: true });
}

if (!existsSync(serverPath)) {
  fail(`Standalone server is missing: ${serverPath}. Run npm run build first.`);
}

if (!process.env.AUTH_SECRET && !process.env.NEXTAUTH_SECRET) {
  fail("AUTH_SECRET is required before starting the production dashboard server.");
}

if (process.env.AUTH_TRUST_HOST !== "true") {
  fail("AUTH_TRUST_HOST=true is required before starting the production dashboard server.");
}

syncDirectory(resolve(root, ".next", "static"), resolve(standaloneDir, ".next", "static"));

const publicDir = resolve(root, "public");
if (existsSync(publicDir)) {
  syncDirectory(publicDir, resolve(standaloneDir, "public"));
}

const server = spawn(process.execPath, [serverPath], {
  cwd: standaloneDir,
  env: process.env,
  stdio: "inherit",
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (!server.killed) server.kill(signal);
  });
}

server.on("exit", (code, signal) => {
  if (signal) {
    process.exit(128 + (signal === "SIGINT" ? 2 : 15));
  }
  process.exit(code ?? 0);
});

server.on("error", (error) => {
  console.error(error);
  process.exit(1);
});
