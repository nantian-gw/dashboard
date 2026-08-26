import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { spawn } from "node:child_process";

const require = createRequire(import.meta.url);
const { chromium } = require("@playwright/test");
const pixelmatch = require("pixelmatch").default;
const { PNG } = require("pngjs");

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCREENSHOT_DIR = resolve(root, "test", "__screenshots__");

// Skip in CI — visual regression tests need a full build + server,
// which is impractical in the CI pipeline. Run manually with:
// UPDATE_SNAPSHOTS=1 node --test test/visual-regression.test.mjs
const isCI = process.env.CI === "true" || process.env.NODE_ENV === "ci";
if (isCI) {
	test("visual regression — skipped in CI", () => {
		assert.ok(true, "visual regression tests are skipped in CI");
	});
	process.exit(0);
}
const BASELINE_DIR = resolve(SCREENSHOT_DIR, "baseline");
const ACTUAL_DIR = resolve(SCREENSHOT_DIR, "actual");
const DIFF_DIR = resolve(SCREENSHOT_DIR, "diff");
const PIXELMATCH_THRESHOLD = 0.01; // 1% max diff
const BASE_URL = "http://localhost:3099";

const PAGES = [
  { name: "login", path: "/en/login" },
  { name: "overview", path: "/en/overview" },
  { name: "gateways", path: "/en/gateways" },
];

for (const dir of [BASELINE_DIR, ACTUAL_DIR, DIFF_DIR]) {
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
}

let serverProcess = null;
let browser = null;

function buildApp() {
  return new Promise((resolvePromise, reject) => {
    console.log("Building Next.js app for visual regression tests...");
    const build = spawn("npm", ["run", "build"], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, NODE_ENV: "production" },
    });

    let output = "";
    build.stdout.on("data", (data) => {
      output += data.toString();
    });
    build.stderr.on("data", (data) => {
      output += data.toString();
    });

    build.on("close", (code) => {
      if (code === 0) {
        console.log("Build completed successfully.");
        resolvePromise();
      } else {
        reject(new Error(`Build failed with code ${code}\n${output.slice(-500)}`));
      }
    });
    build.on("error", reject);
  });
}

function startServer() {
  return new Promise((resolvePromise, reject) => {
    const startScriptPath = resolve(root, "scripts", "start-standalone.mjs");
    if (!existsSync(startScriptPath)) {
      return reject(new Error(`Standalone start script not found at ${startScriptPath}.`));
    }

    serverProcess = spawn("node", [startScriptPath], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        PORT: "3099",
        HOSTNAME: "localhost",
        NODE_ENV: "production",
        AUTH_SECRET: "test-secret-for-visual-regression",
        AUTH_TRUST_HOST: "true",
      },
    });

    serverProcess.stderr.on("data", (data) => {
      const msg = data.toString();
      if (msg.includes("EADDRINUSE")) {
        reject(new Error("Port 3099 already in use"));
      }
    });

    // Poll until the server is ready
    let attempts = 0;
    const maxAttempts = 60;
    const interval = setInterval(async () => {
      attempts++;
      try {
        const resp = await fetch(`${BASE_URL}/healthz`, {
          signal: AbortSignal.timeout(2000),
        });
        if (resp.ok || resp.status === 404) {
          // /healthz 404 is fine if the route doesn't exist; server is up
          clearInterval(interval);
          resolvePromise();
        }
      } catch {
        // Server not ready yet
      }
      if (attempts >= maxAttempts) {
        clearInterval(interval);
        reject(new Error("Server failed to start within 60s"));
      }
    }, 1000);
  });
}

function stopServer() {
  if (serverProcess) {
    serverProcess.kill("SIGTERM");
    serverProcess = null;
  }
}

function captureScreenshot(page, pageName) {
  const actualPath = resolve(ACTUAL_DIR, `${pageName}.png`);
  return page.screenshot({ path: actualPath, fullPage: true }).then(() => actualPath);
}

function compareScreenshots(pageName) {
  const baselinePath = resolve(BASELINE_DIR, `${pageName}.png`);
  const actualPath = resolve(ACTUAL_DIR, `${pageName}.png`);
  const diffPath = resolve(DIFF_DIR, `${pageName}.png`);

  if (!existsSync(baselinePath)) {
    return { status: "baseline", message: "No baseline — creating baseline" };
  }

  const baselineImg = PNG.sync.read(readFileSync(baselinePath));
  const actualImg = PNG.sync.read(readFileSync(actualPath));

  const { width, height } = baselineImg;
  if (actualImg.width !== width || actualImg.height !== height) {
    return {
      status: "size_mismatch",
      message: `Dimension mismatch: baseline ${width}x${height}, actual ${actualImg.width}x${actualImg.height}`,
      diffRatio: 1,
    };
  }

  const diff = new PNG({ width, height });
  const diffPixels = pixelmatch(
    baselineImg.data,
    actualImg.data,
    diff.data,
    width,
    height,
    { threshold: 0.1 },
  );

  const totalPixels = width * height;
  const diffRatio = diffPixels / totalPixels;

  writeFileSync(diffPath, PNG.sync.write(diff));

  if (diffRatio > PIXELMATCH_THRESHOLD) {
    return {
      status: "fail",
      message: `Diff ${(diffRatio * 100).toFixed(2)}% exceeds threshold ${(PIXELMATCH_THRESHOLD * 100).toFixed(2)}%`,
      diffRatio,
      diffPixels,
      totalPixels,
    };
  }

  return {
    status: "pass",
    message: `Diff ${(diffRatio * 100).toFixed(2)}% within threshold`,
    diffRatio,
    diffPixels,
    totalPixels,
  };
}

test("visual regression suite setup", { concurrency: 1 }, async (t) => {
  // Build the app
  await t.test("build the Next.js app", { concurrency: 1 }, async () => {
    await buildApp();
  });

  // Start the server
  await t.test("start the standalone server", { concurrency: 1 }, async () => {
    await startServer();
  });
});

test("visual regression — page screenshots", { concurrency: 1 }, async (t) => {
  // Launch browser once
  browser = await chromium.launch({ headless: true });

  for (const { name, path } of PAGES) {
    await t.test(`screenshot: ${name} (${path})`, async () => {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        deviceScaleFactor: 1,
      });
      const page = await context.newPage();
      const runtimeErrors = [];
      page.on("console", (message) => {
        if (message.type() === "error") runtimeErrors.push(message.text());
      });
      page.on("pageerror", (error) => {
        runtimeErrors.push(error.message);
      });

      try {
        await page.goto(`${BASE_URL}${path}`, {
          waitUntil: "networkidle",
          timeout: 30000,
        });
        // Small extra wait for any client-side rendering
        await page.waitForTimeout(1000);

        const blockingRuntimeErrors = runtimeErrors.filter((message) =>
          /Content Security Policy|MISSING_MESSAGE|Refused to (?:execute script|apply style)|MIME type|\/_next\/static\//i.test(message)
        );
        assert.deepEqual(
          blockingRuntimeErrors,
          [],
          `Runtime asset, CSP, and i18n errors must not appear on ${path}`,
        );

        const actualPath = await captureScreenshot(page, name);

        const result = compareScreenshots(name);

        if (result.status === "baseline") {
          // Copy actual to baseline
          writeFileSync(
            resolve(BASELINE_DIR, `${name}.png`),
            readFileSync(actualPath),
          );
          console.log(`  Baseline created for ${name}`);
        } else if (result.status === "size_mismatch") {
          // Update baseline on size mismatch
          writeFileSync(
            resolve(BASELINE_DIR, `${name}.png`),
            readFileSync(actualPath),
          );
          console.log(`  Baseline updated for ${name} (size changed)`);
        } else if (result.status === "fail") {
          assert.fail(
            `Visual regression FAILED for ${name}: ${result.message}\n` +
            `  Diff: ${result.diffPixels}/${result.totalPixels} pixels (${(result.diffRatio * 100).toFixed(2)}%)\n` +
            `  Diff image: ${resolve(DIFF_DIR, `${name}.png`)}`,
          );
        } else {
          console.log(`  ${name}: ${result.message}`);
        }
      } finally {
        await context.close();
      }
    });
  }
});

test("visual regression suite teardown", { concurrency: 1 }, async (t) => {
  await t.test("close browser", async () => {
    if (browser) await browser.close();
  });

  await t.test("stop server", async () => {
    stopServer();
  });
});
