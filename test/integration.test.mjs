import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test, { describe } from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const ts = require("typescript");

/**
 * Transpile a TypeScript source file to CommonJS at runtime.
 */
function transpile(relativePath) {
  const source = readFileSync(resolve(root, relativePath), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  });
  return outputText;
}

// =========================================================================
// Test 1: API Proxy — header forwarding, stripping, and cache control
// =========================================================================

describe("API Proxy — header processing pipeline", () => {
  function loadProxyHeaders() {
    const outputText = transpile("src/lib/proxy-headers.ts");
    const cjsModule = { exports: {} };
    vm.runInNewContext(outputText, {
      exports: cjsModule.exports,
      Headers,
      module: cjsModule,
      require,
    });
    return cjsModule.exports;
  }

  test("buildProxyHeaders forwards only whitelisted headers", () => {
    const { buildProxyHeaders } = loadProxyHeaders();
    const headers = new Headers({
      accept: "application/json",
      authorization: "Bearer test-token",
      "cache-control": "no-cache",
      "x-evil-injection": "malicious-payload",
      "x-request-id": "abc-123",
    });

    const result = buildProxyHeaders(headers);

    // Whitelisted headers pass through
    assert.equal(result["accept"], "application/json");
    assert.equal(result["authorization"], "Bearer test-token");
    assert.equal(result["cache-control"], "no-cache");
    assert.equal(result["x-request-id"], "abc-123");
    // Non-whitelisted headers are stripped
    assert.equal(result["x-evil-injection"], undefined);
  });

  test("buildProxyHeaders strips hop-by-hop headers even when whitelisted", () => {
    const { buildProxyHeaders } = loadProxyHeaders();
    const headers = new Headers({
      "content-type": "application/json",
      "content-encoding": "gzip",
      "content-length": "42",
      "connection": "keep-alive",
      "transfer-encoding": "chunked",
      "host": "evil.com",
      "x-forwarded-for": "203.0.113.1",
    });

    const result = buildProxyHeaders(headers);

    // content-type is in both forward AND strip lists — strip wins
    assert.equal(result["content-type"], "application/json");
    // Stripped hop-by-hop headers
    assert.equal(result["content-encoding"], undefined);
    assert.equal(result["content-length"], undefined);
    assert.equal(result["connection"], undefined);
    assert.equal(result["transfer-encoding"], undefined);
    // Host is stripped
    assert.equal(result["host"], undefined);
    // Infrastructure headers are stripped
    assert.equal(result["x-forwarded-for"], undefined);
  });

  test("buildProxyHeaders injects extra headers overriding any existing ones regardless of casing", () => {
    const { buildProxyHeaders } = loadProxyHeaders();
    const headers = new Headers({
      authorization: "Bearer client-token",
    });

    const result = buildProxyHeaders(headers, {
      Authorization: "Bearer server-token",
    });

    // The client-supplied lowercase "authorization" must be replaced
    // by the server-injected "Authorization" (capitalized).
    assert.equal(result["authorization"], undefined);
    assert.equal(result["Authorization"], "Bearer server-token");
  });

  test("proxyResponseHeaders strips hop-by-hop headers from upstream response", () => {
    const { proxyResponseHeaders } = loadProxyHeaders();
    const upstreamResponse = {
      headers: new Headers({
        "content-type": "application/json",
        "content-encoding": "gzip",
        "content-length": "512",
        "connection": "close",
        "transfer-encoding": "chunked",
        "x-upstream-custom": "should-survive",
      }),
    };

    const result = proxyResponseHeaders(upstreamResponse);

    assert.equal(result.get("content-type"), "application/json");
    assert.equal(result.get("x-upstream-custom"), "should-survive");
    assert.equal(result.get("content-encoding"), null);
    assert.equal(result.get("content-length"), null);
    assert.equal(result.get("connection"), null);
    assert.equal(result.get("transfer-encoding"), null);
  });

  test("withProxyCacheControl overrides the Cache-Control header", () => {
    const { withProxyCacheControl, PROXY_CACHE_CONTROL } = loadProxyHeaders();
    const headers = new Headers({
      "cache-control": "private, max-age=0",
      "content-type": "application/json",
    });

    const result = withProxyCacheControl(headers);

    assert.equal(result.get("Cache-Control"), PROXY_CACHE_CONTROL);
    assert.match(PROXY_CACHE_CONTROL, /^private\b/);
    assert.doesNotMatch(PROXY_CACHE_CONTROL, /\bpublic\b/);
    assert.equal(result.get("content-type"), "application/json");
  });

  test("BFF cache keys are scoped by a hashed authentication scope", () => {
    const outputText = transpile("src/lib/bff-cache.ts");
    const cjsModule = { exports: {} };
    vm.runInNewContext(outputText, {
      exports: cjsModule.exports,
      module: cjsModule,
      require,
    });
    const { buildAuthCacheScope, buildCacheKey } = cjsModule.exports;

    const firstScope = buildAuthCacheScope("controlplane-token-a", "dataplane-token");
    const secondScope = buildAuthCacheScope("controlplane-token-b", "dataplane-token");
    const key = buildCacheKey("/api/controlplane/v1/summary", "?include=routes", firstScope);

    assert.notEqual(firstScope, secondScope);
    assert.match(key, /^auth:[a-f0-9]{64}:\/api\/controlplane\/v1\/summary\?include=routes$/);
    assert.doesNotMatch(key, /controlplane-token-a|dataplane-token/);
    assert.notEqual(
      key,
      buildCacheKey("/api/controlplane/v1/summary", "?include=routes", secondScope)
    );
    assert.equal(
      buildCacheKey("/api/controlplane/v1/summary", "include=routes", firstScope),
      key
    );
  });
});

// =========================================================================
// Test 2: Data Transformation — feed raw API payloads through admin-models
// =========================================================================

describe("Data Transformation — admin-models", () => {
  function loadAdminModels() {
    const outputText = transpile("src/lib/admin-models.ts");
    const cjsModule = { exports: {} };
    vm.runInNewContext(outputText, {
      console,
      exports: cjsModule.exports,
      module: cjsModule,
      require,
    });
    return cjsModule.exports;
  }

  test("mapRoutesPayload transforms raw HTTP/GRPC/Stream routes into uniform RouteRow array", () => {
    const { mapRoutesPayload } = loadAdminModels();
    const rawPayload = {
      http: [
        {
          name: "my-http-route",
          namespace: "default",
          hostnames: ["api.example.com"],
          parentRefs: [{ name: "my-gateway", namespace: "default" }],
          rules: [{ backendRefs: [{ name: "my-service", namespace: "default", port: 80 }] }],
          status: {
            parents: [
              {
                conditions: [{ type: "Accepted", status: "True" }],
              },
            ],
          },
        },
      ],
      grpc: [
        {
          name: "my-grpc-route",
          namespace: "default",
          hostnames: ["grpc.example.com"],
          parentRefs: [{ name: "my-gateway", namespace: "default" }],
          rules: [{ backendRefs: [{ name: "grpc-service", namespace: "default", port: 50051 }] }],
          status: {
            parents: [
              {
                conditions: [{ type: "Accepted", status: "True" }],
              },
            ],
          },
        },
      ],
      stream: [
        {
          name: "my-tcp-route",
          namespace: "default",
          kind: "TCP",
          parentRefs: [{ name: "my-gateway", namespace: "default" }],
          rules: [{ backendRefs: [{ name: "tcp-service", namespace: "default", port: 9000 }] }],
          status: {
            parents: [
              {
                conditions: [{ type: "Accepted", status: "True" }],
              },
            ],
          },
        },
      ],
    };

    const routes = mapRoutesPayload(rawPayload);

    // Structure: flat array of RouteRow objects
    assert.equal(routes.length, 3, "should return all three route types");

    // HTTPRoute
    assert.equal(routes[0].kind, "HTTPRoute");
    assert.equal(routes[0].name, "my-http-route");
    assert.equal(routes[0].namespace, "default");
    assert.deepEqual(routes[0].hostnames, ["api.example.com"]);
    assert.equal(routes[0].parent, "default/my-gateway");
    assert.equal(routes[0].backend, "default/my-service");
    assert.equal(routes[0].backendCount, 1);
    assert.equal(routes[0].status, "Accepted");

    // GRPCRoute
    assert.equal(routes[1].kind, "GRPCRoute");
    assert.equal(routes[1].name, "my-grpc-route");
    assert.equal(routes[1].namespace, "default");
    assert.deepEqual(routes[1].hostnames, ["grpc.example.com"]);
    assert.equal(routes[1].status, "Accepted");

    // Stream/TCPRoute
    assert.equal(routes[2].kind, "TCPRoute");
    assert.equal(routes[2].name, "my-tcp-route");
    assert.equal(routes[2].backend, "default/tcp-service");
    assert.equal(routes[2].status, "Accepted");
  });

  test("mapGatewayResource transforms a managed resource into a GatewayRow with nested listeners and routes", () => {
    const { mapGatewayResource } = loadAdminModels();
    const gatewayResource = {
      resource: {
        metadata: {
          name: "prod-gateway",
          namespace: "prod",
        },
        spec: {
          gatewayClassName: "nantian",
          listeners: [
            {
              name: "https-listener",
              protocol: "HTTPS",
              port: 443,
              hostname: "api.prod.example.com",
              tls: {
                mode: "Terminate",
                certificateRefs: [{ name: "prod-tls" }],
              },
            },
            {
              name: "http-listener",
              protocol: "HTTP",
              port: 80,
              hostname: "api.prod.example.com",
            },
          ],
        },
        status: {
          addresses: [{ value: "198.51.100.10" }],
          conditions: [{ type: "Programmed", status: "True" }],
          listeners: [
            {
              name: "https-listener",
              conditions: [{ type: "Programmed", status: "True" }],
              attachedRoutes: 3,
            },
            {
              name: "http-listener",
              conditions: [{ type: "Programmed", status: "True" }],
              attachedRoutes: 1,
            },
          ],
        },
      },
    };

    const gateway = mapGatewayResource(gatewayResource);

    // Top-level fields
    assert.equal(gateway.name, "prod-gateway");
    assert.equal(gateway.namespace, "prod");
    assert.equal(gateway.gatewayClass, "nantian");
    assert.equal(gateway.status, "Ready");
    assert.equal(gateway.address, "198.51.100.10");
    assert.equal(gateway.listenerCount, 2);
    assert.equal(gateway.routeCount, 4); // 3 + 1 from listener attachedRoutes

    // Nested listeners
    assert.equal(gateway.listeners.length, 2);
    assert.equal(gateway.listeners[0].name, "https-listener");
    assert.equal(gateway.listeners[0].protocol, "HTTPS");
    assert.equal(gateway.listeners[0].port, 443);
    assert.equal(gateway.listeners[0].status, "Ready");
    assert.ok(gateway.listeners[0].tls);
    assert.equal(gateway.listeners[0].tls.mode, "Terminate");

    assert.equal(gateway.listeners[1].name, "http-listener");
    assert.equal(gateway.listeners[1].protocol, "HTTP");
    assert.equal(gateway.listeners[1].port, 80);
    assert.equal(gateway.listeners[1].status, "Ready");

    // Check manifest is a YAML string (toYaml uses js-yaml)
    assert.ok(typeof gateway.manifest === "string", "manifest must be a string");
    assert.ok(gateway.manifest.length > 0, "manifest must not be empty");
  });

  test("mapNodePayload correctly identifies connected, ready, drifted, and disconnected nodes", () => {
    const { mapNodePayload } = loadAdminModels();
    const rawPayload = [
      {
        nodeId: "node-ready",
        connected: true,
        ready: true,
        lastConfigStatus: "ACK",
        lastAckVersion: "v2",
        lastSentVersion: "v2",
        lastSeenAt: "2026-08-10T10:00:00Z",
      },
      {
        nodeId: "node-drifted",
        connected: true,
        ready: true,
        lastConfigStatus: "ACK",
        lastAckVersion: "v1",
        lastSentVersion: "v2",
        lastSeenAt: "2026-08-10T09:55:00Z",
      },
      {
        nodeId: "node-disconnected",
        connected: false,
        ready: true,
        lastConfigStatus: "ACK",
        lastAckVersion: "v1",
        lastSentVersion: "v1",
        lastSeenAt: "2026-08-09T12:00:00Z",
      },
      {
        nodeId: "node-never-acked",
        connected: true,
        ready: false,
        lastConfigStatus: "STALE",
        lastAckVersion: "",
        lastSentVersion: "v1",
        lastSeenAt: "2026-08-10T08:00:00Z",
      },
    ];

    const nodes = mapNodePayload(rawPayload);

    assert.equal(nodes.length, 4);

    // Ready node
    assert.equal(nodes[0].name, "node-ready");
    assert.equal(nodes[0].connected, true);
    assert.equal(nodes[0].ready, true);
    assert.equal(nodes[0].status, "Ready");
    assert.equal(nodes[0].drifted, false);

    // Drifted node: connected, ready, but versions mismatch
    assert.equal(nodes[1].name, "node-drifted");
    assert.equal(nodes[1].connected, true);
    assert.equal(nodes[1].ready, true);
    assert.equal(nodes[1].status, "Ready");
    assert.equal(nodes[1].drifted, true);

    // Disconnected node: not connected, ready becomes false
    assert.equal(nodes[2].name, "node-disconnected");
    assert.equal(nodes[2].connected, false);
    assert.equal(nodes[2].ready, false);
    assert.equal(nodes[2].status, "Disconnected");
    assert.equal(nodes[2].ackState, "Disconnected");

    // Never-acked node: connected but never acked → not ready, status Unknown
    assert.equal(nodes[3].name, "node-never-acked");
    assert.equal(nodes[3].connected, true);
    assert.equal(nodes[3].ready, false);
    assert.equal(nodes[3].status, "Unknown");
    assert.equal(nodes[3].ackState, "STALE");
  });

  test("mapControlplaneSummary derives listener health from listener statuses when counts absent", () => {
    const { mapControlplaneSummary } = loadAdminModels();
    const summary = mapControlplaneSummary(
      { gatewayCount: 2, listenerCount: 3 },
      [
        { status: { programmed: { status: "True" } } },
        { status: { programmed: { status: "False" } } },
        { status: { programmed: { status: "Unknown" } } },
      ]
    );

    assert.equal(summary.readyListenerCount, 1);
    assert.equal(summary.failedListenerCount, 1);
    assert.equal(summary.warningListenerCount, 1);
  });

  test("mapDiagnostics surfaces dataplane degradation, controlplane warnings, and infrastructure warnings", () => {
    const { mapDiagnostics } = loadAdminModels();
    const issues = mapDiagnostics(
      { warnings: ["Controlplane cert expiring soon"] },
      { warnings: ["Infrastructure node disk usage > 80%"] },
      {
        availability: { state: "degraded", reason: "unauthorized" },
        warningOverview: { messages: ["Dataplane memory high"] },
      }
    );

    assert.equal(issues.length, 4);

    // Controlplane warning
    assert.equal(issues[0].severity, "warning");
    assert.equal(issues[0].source, "controlplane");
    assert.match(issues[0].title, /Controlplane cert expiring soon/);

    // Infrastructure warning
    assert.equal(issues[1].severity, "warning");
    assert.equal(issues[1].source, "infrastructure");
    assert.match(issues[1].title, /Infrastructure node disk usage/);

    // Dataplane degradation
    assert.equal(issues[2].severity, "warning");
    assert.equal(issues[2].source, "dataplane");
    assert.match(issues[2].title, /Dataplane summary unavailable/);

    // Dataplane warning
    assert.equal(issues[3].severity, "warning");
    assert.equal(issues[3].source, "dataplane");
    assert.match(issues[3].title, /Dataplane memory high/);
  });
});

// =========================================================================
// Test 3: Auth Flow — credential verification against mock controlplane
// =========================================================================

describe("Auth Flow — credential verification", () => {
  /**
   * Load the auth module with a mock fetch implementation so we can
   * simulate controlplane responses without a running backend.
   */
  function loadAuth({ fetchImpl, consoleImpl = console }) {
    const outputText = transpile("src/lib/auth.ts");

    let authConfig;
    let credentialsConfig;
    const mockRequire = (specifier) => {
      if (specifier === "next-auth") {
        return {
          __esModule: true,
          CredentialsSignin: class CredentialsSignin extends Error {
            constructor(message, errorOptions) {
              super(message, errorOptions);
              this.name = "CredentialsSignin";
              this.type = "CredentialsSignin";
              this.code = "credentials";
            }
          },
          default: (config) => {
            authConfig = config;
            return {
              handlers: {},
              auth: () => undefined,
              signIn: () => undefined,
              signOut: () => undefined,
            };
          },
        };
      }

      if (specifier === "next-auth/providers/credentials") {
        return {
          __esModule: true,
          default: (config) => {
            credentialsConfig = config;
            return config;
          },
        };
      }

      if (specifier === "next-auth/jwt") {
        return {
          getToken: async () => null,
        };
      }

      if (specifier === "@/lib/admin-urls") {
        return {
          CONTROLPLANE_ADMIN_URL: "http://controlplane.test",
        };
      }

      if (specifier === "./rate-limit") {
        // Return a minimal rate limiter that allows all requests
        return {
          createFixedWindowRateLimiter: () => ({
            check: () => ({ allowed: true }),
            reset: () => {},
          }),
        };
      }

      return require(specifier);
    };

    const cjsModule = { exports: {} };
    const timers = new Set();
    const context = {
      AbortController,
      clearTimeout: (timer) => {
        timers.delete(timer);
        clearTimeout(timer);
      },
      exports: cjsModule.exports,
      console: consoleImpl,
      fetch: fetchImpl,
      module: cjsModule,
      process: {
        env: {
          AUTH_SECRET: "test-auth-secret",
        },
      },
      require: mockRequire,
      setTimeout: (handler, delay) => {
        const timer = setTimeout(handler, delay);
        timers.add(timer);
        return timer;
      },
    };

    vm.runInNewContext(outputText, context);

    for (const timer of timers) {
      clearTimeout(timer);
    }

    return {
      ...cjsModule.exports,
      authConfig,
      credentialsConfig,
    };
  }

  test("valid credentials produce a session with expected user profile", async () => {
    const { credentialsConfig } = loadAuth({
      fetchImpl: async (url, init) => {
        assert.equal(url, "http://controlplane.test/v1/auth/verify");
        assert.equal(init.headers.Authorization, "Bearer valid-token");
        return {
          ok: true,
          status: 200,
          json: async () => ({ authenticated: true }),
        };
      },
    });

    const user = await credentialsConfig.authorize({ token: "valid-token" });

    assert.equal(user.id, "admin");
    assert.equal(user.name, "Admin");
    assert.equal(user.email, "admin@nantian-gw");
    assert.equal(user.token, "valid-token");
  });

  test("invalid credentials throw an InvalidCredentialsError", async () => {
    const { credentialsConfig } = loadAuth({
      fetchImpl: async () => ({
        ok: false,
        status: 401,
        json: async () => null,
      }),
    });

    await assert.rejects(
      credentialsConfig.authorize({ token: "bad-token" }),
      (error) => error.code === "invalid"
    );
  });

  test("network error during verification throws a NetworkCredentialsError", async () => {
    const { credentialsConfig } = loadAuth({
      fetchImpl: async () => {
        throw new Error("upstream connection refused");
      },
    });

    await assert.rejects(
      credentialsConfig.authorize({ token: "secret-token" }),
      (error) => {
        return error.code === "network";
      }
    );
  });

  test("empty token string returns null without making any fetch call", async () => {
    let fetchCalls = 0;
    const { credentialsConfig } = loadAuth({
      fetchImpl: async () => {
        fetchCalls += 1;
        return { ok: true, status: 200 };
      },
    });

    const result = await credentialsConfig.authorize({ token: "  " });

    assert.equal(result, null);
    assert.equal(fetchCalls, 0, "must not call backend when token is empty");
  });

  test("403 response from controlplane throws InvalidCredentialsError", async () => {
    const { credentialsConfig } = loadAuth({
      fetchImpl: async () => ({
        ok: false,
        status: 403,
        json: async () => null,
      }),
    });

    await assert.rejects(
      credentialsConfig.authorize({ token: "forbidden-token" }),
      (error) => error.code === "invalid"
    );
  });

  test("500 response from controlplane throws NetworkCredentialsError", async () => {
    const { credentialsConfig } = loadAuth({
      fetchImpl: async () => ({
        ok: false,
        status: 500,
        json: async () => null,
      }),
    });

    await assert.rejects(
      credentialsConfig.authorize({ token: "server-error-token" }),
      (error) => error.code === "network"
    );
  });
});
