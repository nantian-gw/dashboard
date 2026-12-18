import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test, { describe } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const realRequire = createRequire(import.meta.url);
const ts = realRequire("typescript");

const CONTROLPLANE_URL = "http://controlplane.internal:18081";
const DATAPLANE_URL = "http://dataplane.internal:19080";

function transpile(source) {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText;
}

function execModule(relativePath, extraGlobals, customRequire) {
  const outputText = transpile(readFileSync(resolve(root, relativePath), "utf8"));
  const cjsModule = { exports: {} };
  vm.runInNewContext(outputText, {
    exports: cjsModule.exports,
    module: cjsModule,
    require: customRequire ?? realRequire,
    ...extraGlobals,
  });
  return cjsModule.exports;
}

describe("resolveProxyTargetUrl", () => {
  const mod = execModule("src/lib/proxy-target.ts", { URL });
  const { resolveProxyTargetUrl } = mod;

  test("rejects paths that switch to a foreign host", () => {
    for (const path of [
      "//evil.example/x",
      "//evil.example/v1/x",
      "/\\evil.example/x",
      "\\\\evil.example/x",
      "http://evil.example/x",
      "https://evil.example/x",
      "//user@evil.example/x",
      "/\t/evil.example/x",
    ]) {
      assert.equal(
        resolveProxyTargetUrl(path, CONTROLPLANE_URL),
        null,
        `expected ${JSON.stringify(path)} to be rejected`
      );
    }
  });

  test("rejects encoded-dot and non-root-relative paths that can smuggle //", () => {
    for (const path of [
      "/%2e%2e//evil.example/x",
      "/%2E%2E//evil.example/x",
      "/..//evil.example/x",
      "v1/summary",
      "",
    ]) {
      assert.equal(
        resolveProxyTargetUrl(path, CONTROLPLANE_URL),
        null,
        `expected ${JSON.stringify(path)} to be rejected`
      );
    }
  });

  test("accepts legitimate upstream paths and preserves query strings", () => {
    const resolved = resolveProxyTargetUrl("/v1/resources?kind=Gateway", CONTROLPLANE_URL);
    assert.ok(resolved);
    assert.equal(resolved.origin, CONTROLPLANE_URL);
    assert.equal(resolved.pathname, "/v1/resources");
    assert.equal(resolved.search, "?kind=Gateway");

    for (const path of ["/", "/v1/summary", "/v1/nodes"]) {
      const url = resolveProxyTargetUrl(path, DATAPLANE_URL);
      assert.ok(url, `${path} should resolve`);
      assert.equal(url.origin, DATAPLANE_URL);
    }
  });

  test("returns null for an invalid base target", () => {
    assert.equal(resolveProxyTargetUrl("/v1/summary", "not a url"), null);
  });
});

describe("BFF proxy routes reject foreign-origin paths", () => {
  function createHarness() {
    const fetchCalls = [];

    class StubResponse {
      constructor(body, init = {}) {
        this.body = body ?? null;
        this.status = init.status ?? 200;
        this.headers = new Headers(init.headers ?? {});
        this.ok = this.status >= 200 && this.status < 300;
      }

      static json(body, init = {}) {
        return new StubResponse(JSON.stringify(body), {
          ...init,
          headers: { "content-type": "application/json", ...(init.headers ?? {}) },
        });
      }

      async text() {
        return this.body ?? "";
      }

      async json() {
        return JSON.parse(this.body);
      }
    }

    const env = {
      ...process.env,
      CONTROLPLANE_ADMIN_URL: CONTROLPLANE_URL,
      DATAPLANE_ADMIN_URL: DATAPLANE_URL,
      DATAPLANE_BEARER_TOKEN: "",
    };

    const fetchStub = async (input, init) => {
      fetchCalls.push({ url: String(input), method: init?.method, headers: init?.headers });
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const stubs = {
      "next/server": { NextRequest: class {}, NextResponse: StubResponse },
      "@opentelemetry/api": {
        trace: {
          getTracer: () => ({
            startSpan: () => ({ setAttribute() {}, end() {} }),
          }),
        },
      },
      "@/lib/auth": { getServerAccessToken: async () => "session-token" },
      "@/lib/admin-models": {
        asManagedResourceArray: (value) => (Array.isArray(value) ? value : []),
        mapBackendTlsPolicyResource: (value) => value,
        mapBackendLbPolicyResource: (value) => value,
        mapDiagnostics: (...args) => args,
        mapGatewayResource: (value) => value,
        mapNodePayload: (value) => value,
        mapRoutesPayload: (value) => value,
      },
    };

    const moduleCache = new Map();

    function customRequire(specifier) {
      if (Object.prototype.hasOwnProperty.call(stubs, specifier)) {
        return stubs[specifier];
      }
      if (specifier.startsWith("@/")) {
        return loadSrc(resolve(root, "src", `${specifier.slice(2)}.ts`));
      }
      return realRequire(specifier);
    }

    function loadSrc(filePath) {
      if (moduleCache.has(filePath)) return moduleCache.get(filePath);
      const outputText = transpile(readFileSync(filePath, "utf8"));
      const cjsModule = { exports: {} };
      vm.runInNewContext(outputText, {
        exports: cjsModule.exports,
        module: cjsModule,
        require: customRequire,
        process: { env },
        URL,
        Headers,
        Response,
        Buffer,
        console,
        setTimeout,
        clearTimeout,
        AbortController,
        fetch: fetchStub,
      });
      moduleCache.set(filePath, cjsModule.exports);
      return cjsModule.exports;
    }

    return {
      fetchCalls,
      loadRoute(relativePath) {
        return loadSrc(resolve(root, relativePath));
      },
    };
  }

  function makeRequest(pathname, search = "", method = "GET") {
    return {
      method,
      nextUrl: { pathname, search },
      headers: new Headers({ accept: "application/json" }),
    };
  }

  const maliciousControlplanePaths = [
    "/api/controlplane//evil.example/v1/x",
    "/api/controlplane/\\evil.example/v1/x",
    "/api/controlplane/%2e%2e//evil.example/v1/x",
  ];
  const maliciousDataplanePaths = [
    "/api/dataplane//evil.example/v1/x",
    "/api/dataplane/\\evil.example/v1/x",
    "/api/dataplane/%2e%2e//evil.example/v1/x",
  ];

  test("controlplane proxy returns 400 and never calls fetch for foreign-origin paths", async () => {
    for (const pathname of maliciousControlplanePaths) {
      const harness = createHarness();
      const route = harness.loadRoute("src/app/api/controlplane/[[...slug]]/route.ts");
      const response = await route.handler(makeRequest(pathname));
      assert.equal(response.status, 400, `${pathname} should return 400`);
      assert.equal(JSON.parse(response.body).error, "invalid_proxy_path");
      assert.equal(harness.fetchCalls.length, 0, `${pathname} must not call fetch`);
    }
  });

  test("dataplane proxy returns 400 and never calls fetch for foreign-origin paths", async () => {
    for (const pathname of maliciousDataplanePaths) {
      const harness = createHarness();
      const route = harness.loadRoute("src/app/api/dataplane/[[...slug]]/route.ts");
      const response = await route.handler(makeRequest(pathname));
      assert.equal(response.status, 400, `${pathname} should return 400`);
      assert.equal(JSON.parse(response.body).error, "invalid_proxy_path");
      assert.equal(harness.fetchCalls.length, 0, `${pathname} must not call fetch`);
    }
  });

  test("controlplane proxy forwards legitimate paths to the configured upstream", async () => {
    const harness = createHarness();
    const route = harness.loadRoute("src/app/api/controlplane/[[...slug]]/route.ts");

    await route.handler(makeRequest("/api/controlplane/v1/summary"));
    await route.handler(
      makeRequest("/api/controlplane/v1/resources", "?kind=Gateway")
    );

    assert.equal(harness.fetchCalls.length, 2);
    assert.equal(harness.fetchCalls[0].url, `${CONTROLPLANE_URL}/v1/summary`);
    assert.equal(
      harness.fetchCalls[1].url,
      `${CONTROLPLANE_URL}/v1/resources?kind=Gateway`
    );
    for (const call of harness.fetchCalls) {
      assert.equal(new URL(call.url).origin, CONTROLPLANE_URL);
    }
  });

  test("dataplane proxy keeps legitimate paths on their configured upstreams", async () => {
    const summaryHarness = createHarness();
    const summaryRoute = summaryHarness.loadRoute(
      "src/app/api/dataplane/[[...slug]]/route.ts"
    );
    await summaryRoute.handler(makeRequest("/api/dataplane/v1/summary"));
    assert.equal(summaryHarness.fetchCalls.length, 1);
    assert.equal(summaryHarness.fetchCalls[0].url, `${DATAPLANE_URL}/v1/summary`);

    const nodesHarness = createHarness();
    const nodesRoute = nodesHarness.loadRoute(
      "src/app/api/dataplane/[[...slug]]/route.ts"
    );
    await nodesRoute.handler(makeRequest("/api/dataplane/v1/nodes"));
    assert.equal(nodesHarness.fetchCalls.length, 1);
    assert.equal(nodesHarness.fetchCalls[0].url, `${CONTROLPLANE_URL}/v1/nodes`);
  });
});
