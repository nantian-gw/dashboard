import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const realRequire = createRequire(import.meta.url);
const ts = realRequire("typescript");

function loadNextConfig(env = {}) {
  const source = readFileSync(resolve(root, "next.config.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

  const cjsModule = { exports: {} };
  const mockRequire = (specifier) => {
    if (specifier === "next-intl/plugin") {
      return {
        __esModule: true,
        default: () => (config) => config,
      };
    }
    return realRequire(specifier);
  };

  vm.runInNewContext(outputText, {
    exports: cjsModule.exports,
    module: cjsModule,
    process: {
      cwd: () => root,
      env: {
        ...process.env,
        DASHBOARD_ENABLE_HSTS: undefined,
        ...env,
      },
    },
    require: mockRequire,
  });

  return cjsModule.exports.default ?? cjsModule.exports;
}

function loadProxy({ parentEnv = {}, env = {}, authImpl = async () => null } = {}) {
  const source = readFileSync(resolve(root, "src/proxy.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

  class MockNextResponse {
    constructor(type, url, init = {}) {
      this.type = type;
      this.url = url;
      this.headers = new Headers();
      if (init.request?.headers) {
        const requestHeaders = new Headers(init.request.headers);
        const keys = [];
        for (const [key, value] of requestHeaders) {
          keys.push(key);
          this.headers.set(`x-middleware-request-${key}`, value);
        }
        this.headers.set("x-middleware-override-headers", keys.join(","));
      }
    }

    static next(init) {
      return new MockNextResponse("next", undefined, init);
    }

    static redirect(url) {
      const response = new MockNextResponse("redirect", url.toString());
      response.headers.set("location", url.toString());
      return response;
    }
  }

  const mockRequire = (specifier) => {
    if (specifier === "@/lib/auth") {
      return { auth: authImpl };
    }
    if (specifier === "@/lib/csrf") {
      return {
        generateCsrfToken: () => "test-csrf-token",
        getCsrfCookieHeader: () => "x-csrf-token=test-csrf-token; Path=/; SameSite=Strict; HttpOnly; Secure",
      };
    }
    if (specifier === "next-intl/middleware") {
      return {
        __esModule: true,
        default: () => () => MockNextResponse.next(),
      };
    }
    if (specifier === "./i18n/routing") {
      return { routing: { defaultLocale: "en", locales: ["en", "zh"] } };
    }
    if (specifier === "next/server") {
      return {
        NextResponse: MockNextResponse,
      };
    }
    return realRequire(specifier);
  };

  const cjsModule = { exports: {} };
  vm.runInNewContext(outputText, {
    exports: cjsModule.exports,
    module: cjsModule,
    process: {
      env: {
        ...parentEnv,
        DASHBOARD_ENABLE_HSTS: undefined,
        ...env,
      },
    },
    require: mockRequire,
    Headers,
    URL,
  });

  return {
    proxy: cjsModule.exports.default,
    createRequest(pathname, init = {}) {
      const url = new URL(pathname, "http://dashboard.test");
      const headers = new Headers(init.headers);
      return {
        url: url.toString(),
        nextUrl: { pathname, protocol: "http:" },
        headers,
        cookies: {
          has: (name) =>
            headers
              .get("cookie")
              ?.split(";")
              .map((value) => value.trim())
              .some((value) => value.startsWith(`${name}=`)) ?? false,
        },
      };
    },
  };
}

async function headerMap(config) {
  const rules = await config.headers();
  assert.equal(rules.length, 1);
  assert.equal(rules[0].source, "/:path*");
  return new Map(rules[0].headers.map((header) => [header.key, header.value]));
}

test("dashboard config emits baseline security headers", async () => {
  const config = loadNextConfig();
  const headers = await headerMap(config);

  assert.equal(headers.get("X-Frame-Options"), "DENY");
  assert.equal(headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(headers.get("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.match(headers.get("Permissions-Policy"), /camera=\(\)/);
  assert.match(headers.get("Permissions-Policy"), /microphone=\(\)/);
  assert.match(headers.get("Permissions-Policy"), /geolocation=\(\)/);
  assert.match(headers.get("Permissions-Policy"), /payment=\(\)/);
  assert.match(headers.get("Permissions-Policy"), /usb=\(\)/);
  assert.match(headers.get("Permissions-Policy"), /interest-cohort=\(\)/);

  // CSP is now set dynamically in the proxy middleware (src/proxy.ts)
  // with per-request nonce, not in the static next.config headers.
  assert.equal(headers.has("Content-Security-Policy"), false);
});

test("dashboard config does not bake HSTS into build-time headers", async () => {
  const defaultHeaders = await headerMap(loadNextConfig());
  assert.equal(defaultHeaders.has("Strict-Transport-Security"), false);

  const hstsHeaders = await headerMap(loadNextConfig({
    DASHBOARD_ENABLE_HSTS: "true",
  }));
  assert.equal(hstsHeaders.has("Strict-Transport-Security"), false);
});

test("dashboard proxy runtime HSTS defaults off even when parent env is set", async () => {
  const { proxy, createRequest } = loadProxy({
    parentEnv: { DASHBOARD_ENABLE_HSTS: "true" },
    env: {},
  });

  const response = await proxy(createRequest("/en/login"));
  assert.equal(response.headers.get("Strict-Transport-Security"), null);
});

test("dashboard proxy runtime HSTS is opt-in", async () => {
  const { proxy, createRequest } = loadProxy({
    env: { DASHBOARD_ENABLE_HSTS: "true" },
  });

  const response = await proxy(createRequest("/en/login"));
  assert.equal(
    response.headers.get("Strict-Transport-Security"),
    "max-age=31536000; includeSubDomains"
  );
});

test("dashboard proxy sets CSP with per-request nonce", async () => {
  const { proxy, createRequest } = loadProxy();

  const response = await proxy(createRequest("/en/login"));
  const csp = response.headers.get("Content-Security-Policy");
  assert.ok(csp, "CSP header must be present");
  assert.match(csp, /script-src 'self' 'nonce-/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  assert.doesNotMatch(csp, /'strict-dynamic'/);
  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
});

test("dashboard proxy forwards CSP nonce into rendered page requests", async () => {
  const { proxy, createRequest } = loadProxy();

  const response = await proxy(createRequest("/en/login"));
  const csp = response.headers.get("Content-Security-Policy");
  const nonce = csp?.match(/'nonce-([^']+)'/)?.[1];

  assert.ok(nonce, "CSP must include a script nonce");
  assert.equal(response.headers.get("x-middleware-request-x-nonce"), nonce);
  assert.equal(response.headers.get("x-middleware-request-content-security-policy"), csp);
  assert.match(
    response.headers.get("x-middleware-override-headers") ?? "",
    /(?:^|,)x-nonce(?:,|$)/
  );
  assert.match(
    response.headers.get("x-middleware-override-headers") ?? "",
    /(?:^|,)content-security-policy(?:,|$)/
  );
});

test("dashboard proxy does not attach internal request override headers to redirects", async () => {
  const { proxy, createRequest } = loadProxy();

  const response = await proxy(createRequest("/"));

  assert.equal(response.type, "redirect");
  assert.equal(response.headers.get("x-middleware-override-headers"), null);
  assert.equal(response.headers.get("x-middleware-request-x-nonce"), null);
  assert.ok(response.headers.get("Content-Security-Policy"));
});

test("dashboard proxy does not rotate page-only headers on API requests", async () => {
  const { proxy, createRequest } = loadProxy();

  const response = await proxy(createRequest("/api/controlplane/v1/summary"));

  assert.equal(response.headers.get("Content-Security-Policy"), null);
  assert.equal(response.headers.get("Set-Cookie"), null);
});

test("dashboard proxy redirects missing session cookies without calling auth", async () => {
  let authCalls = 0;
  const { proxy, createRequest } = loadProxy({
    authImpl: async () => {
      authCalls += 1;
      return null;
    },
  });

  const response = await proxy(createRequest("/en/gateways"));

  assert.equal(authCalls, 0);
  assert.equal(response.type, "redirect");
  assert.equal(response.url, "http://dashboard.test/en/login?callbackUrl=%2Fen%2Fgateways");
});

test("dashboard proxy defers session-cookie page validation to the layout", async () => {
  let authCalls = 0;
  const { proxy, createRequest } = loadProxy({
    authImpl: async () => {
      authCalls += 1;
      return { user: { name: "Admin" } };
    },
  });

  const response = await proxy(createRequest("/en/gateways", {
    headers: { cookie: "authjs.session-token=session-token" },
  }));

  assert.equal(authCalls, 0);
  assert.equal(response.type, "next");
  assert.ok(response.headers.get("Content-Security-Policy"));
  assert.ok(response.headers.get("Set-Cookie"));
});

test("dashboard proxy redirects bare root requests to the localized login page", async () => {
  const { proxy, createRequest } = loadProxy();

  const response = await proxy(createRequest("/"));
  assert.equal(response.type, "redirect");
  assert.equal(response.url, "http://dashboard.test/en/login");
});

test("dashboard keeps existing Next config behavior", () => {
  const config = loadNextConfig();

  assert.deepEqual(Array.from(config.transpilePackages), ["recharts"]);
  assert.equal(config.output, "standalone");
  assert.equal(config.poweredByHeader, false);
  assert.equal(config.turbopack.root, process.cwd());
  assert.deepEqual(
    Array.from(config.experimental.optimizePackageImports),
    ["lucide-react"]
  );
});
