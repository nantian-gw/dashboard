import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { encode as encodeAuthJwt, getToken as realGetToken } from "@auth/core/jwt";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const realRequire = createRequire(import.meta.url);
const ts = realRequire("typescript");

function loadRateLimitModule() {
  const source = readFileSync(resolve(root, "src/lib/rate-limit.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

  const cjsModule = { exports: {} };
  vm.runInNewContext(outputText, {
    exports: cjsModule.exports,
    module: cjsModule,
    require: realRequire,
  });

  return cjsModule.exports;
}

function loadAuth({
  fetchImpl,
  consoleImpl = console,
  authImpl = () => undefined,
  getTokenImpl = async () => null,
  env = {},
}) {
  const source = readFileSync(resolve(root, "src/lib/auth.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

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
            auth: authImpl,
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
        getToken: getTokenImpl,
      };
    }

    if (specifier === "@/lib/admin-urls") {
      return {
        CONTROLPLANE_ADMIN_URL: "http://controlplane.test",
      };
    }

    if (specifier === "./rate-limit") {
      return loadRateLimitModule();
    }

    return realRequire(specifier);
  };

  const processEnv = {
    AUTH_SECRET: "test-auth-secret",
    ...env,
  };
  for (const key of Object.keys(processEnv)) {
    if (processEnv[key] === undefined) delete processEnv[key];
  }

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
      env: processEnv,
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

function loadAuthWithStatus(status) {
  const ok = status >= 200 && status < 300;
  return loadAuth({
    fetchImpl: async () => ({
      ok,
      status,
      json: async () => ok ? { authenticated: true } : null,
    }),
  });
}

test("200 allows authentication", async () => {
  const { verifyTokenAgainstControlplane, credentialsConfig } =
    loadAuthWithStatus(200);

  assert.equal(
    await verifyTokenAgainstControlplane("secret-token"),
    "valid"
  );

  const user = await credentialsConfig.authorize({ token: "secret-token" });
  assert.equal(user.id, "admin");
  assert.equal(user.name, "Admin");
  assert.equal(user.email, "admin@nantian-gw");
  assert.equal(user.token, "secret-token");
});

test("200 with authenticated false denies authentication", async () => {
  const { verifyTokenAgainstControlplane, credentialsConfig } = loadAuth({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => ({ authenticated: false }),
    }),
  });

  assert.equal(
    await verifyTokenAgainstControlplane("bad-token"),
    "invalid"
  );
  await assert.rejects(
    credentialsConfig.authorize({ token: "bad-token" }),
    (error) => error.code === "invalid"
  );
});

test("204 allows authentication", async () => {
  const { verifyTokenAgainstControlplane } = loadAuthWithStatus(204);

  assert.equal(
    await verifyTokenAgainstControlplane("secret-token"),
    "valid"
  );
});

test("401 denies authentication", async () => {
  const { verifyTokenAgainstControlplane, credentialsConfig } =
    loadAuthWithStatus(401);

  assert.equal(
    await verifyTokenAgainstControlplane("secret-token"),
    "invalid"
  );
  await assert.rejects(
    credentialsConfig.authorize({ token: "secret-token" }),
    (error) => error.code === "invalid"
  );
});

test("403 denies authentication", async () => {
  const { verifyTokenAgainstControlplane } = loadAuthWithStatus(403);

  assert.equal(
    await verifyTokenAgainstControlplane("secret-token"),
    "invalid"
  );
});

test("404 denies authentication", async () => {
  const { verifyTokenAgainstControlplane } = loadAuthWithStatus(404);

  assert.equal(
    await verifyTokenAgainstControlplane("secret-token"),
    "network_error"
  );
});

test("500 denies authentication", async () => {
  const { verifyTokenAgainstControlplane } = loadAuthWithStatus(500);

  assert.equal(
    await verifyTokenAgainstControlplane("secret-token"),
    "network_error"
  );
});

test("thrown fetch error denies authentication", async () => {
  const { verifyTokenAgainstControlplane } = loadAuth({
    fetchImpl: async () => {
      throw new Error("upstream unavailable");
    },
  });

  assert.equal(
    await verifyTokenAgainstControlplane("secret-token"),
    "network_error"
  );
});

test("AbortError-style thrown error denies authentication", async () => {
  const { verifyTokenAgainstControlplane } = loadAuth({
    fetchImpl: async () => {
      throw new DOMException("operation aborted", "AbortError");
    },
  });

  assert.equal(
    await verifyTokenAgainstControlplane("secret-token"),
    "network_error"
  );
});

test("verification sends bearer token to controlplane summary with abort signal", async () => {
  let call;
  const { verifyTokenAgainstControlplane } = loadAuth({
    fetchImpl: async (url, init) => {
      call = { url, init };
      return { ok: true, status: 200, json: async () => ({ authenticated: true }) };
    },
  });

  assert.equal(
    await verifyTokenAgainstControlplane("secret-token"),
    "valid"
  );

  assert.equal(call.url, "http://controlplane.test/v1/auth/verify");
  assert.equal(call.init.headers.Authorization, "Bearer secret-token");
  assert.ok(call.init.signal instanceof AbortSignal);
});

test("session callback does not expose the bearer token to the browser session", async () => {
  const { authConfig } = loadAuth({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ authenticated: true }) }),
  });

  const session = await authConfig.callbacks.session({
    session: { user: { name: "Admin", email: "admin@nantian-gw" } },
    token: { accessToken: "secret-token" },
  });

  assert.equal(session.user.token, undefined);
});

test("server access token is read from the encrypted Auth.js JWT", async () => {
  let getTokenCall;
  let authCalls = 0;
  const { getServerAccessToken } = loadAuth({
    authImpl: async () => {
      authCalls += 1;
      return { user: { name: "Admin" } };
    },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ authenticated: true }) }),
    getTokenImpl: async (params) => {
      getTokenCall = params;
      return { accessToken: " secret-token " };
    },
  });

  const token = await getServerAccessToken(
    new Request("http://dashboard.test/api/controlplane/v1/summary")
  );

  assert.equal(token, "secret-token");
  assert.equal(getTokenCall.secret, "test-auth-secret");
  assert.equal(getTokenCall.secureCookie, false);
  assert.equal(authCalls, 0);
});

test("server access token uses secure Auth.js cookie lookup behind HTTPS", async () => {
  let secureCookie;
  const { getServerAccessToken } = loadAuth({
    authImpl: async () => ({ user: { name: "Admin" } }),
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ authenticated: true }) }),
    getTokenImpl: async (params) => {
      secureCookie = params.secureCookie;
      return { accessToken: "secret-token" };
    },
  });

  await getServerAccessToken(
    new Request("http://dashboard.test/api/controlplane/v1/summary", {
      headers: { "x-forwarded-proto": "https" },
    })
  );

  assert.equal(secureCookie, true);
});

test("server access token is absent when the request has no Auth.js JWT", async () => {
  let getTokenCalls = 0;
  const { getServerAccessToken } = loadAuth({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ authenticated: true }) }),
    getTokenImpl: async () => {
      getTokenCalls += 1;
      return null;
    },
  });

  const token = await getServerAccessToken(
    new Request("http://dashboard.test/api/controlplane/v1/summary")
  );

  assert.equal(token, null);
  assert.equal(getTokenCalls, 1);
});

test("server access token is not discarded by the local refresh timestamp", async () => {
  const { getServerAccessToken } = loadAuth({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ authenticated: true }) }),
    getTokenImpl: async () => ({
      accessToken: "secret-token",
      expiresAt: Date.now() - 1000,
    }),
  });

  const token = await getServerAccessToken(
    new Request("http://dashboard.test/api/controlplane/v1/summary")
  );

  assert.equal(token, "secret-token");
});

test("NEXTAUTH_SECRET fallback is used for both NextAuth and getServerAccessToken", async () => {
  const secret = "nextauth-fallback-secret";
  const jwt = await encodeAuthJwt({
    token: { accessToken: "secret-token" },
    secret,
    salt: "authjs.session-token",
  });
  const { authConfig, getServerAccessToken } = loadAuth({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ authenticated: true }) }),
    getTokenImpl: realGetToken,
    env: { AUTH_SECRET: undefined, NEXTAUTH_SECRET: secret },
  });

  assert.equal(authConfig.secret, secret);

  const token = await getServerAccessToken(
    new Request("http://dashboard.test/api/controlplane/v1/summary", {
      headers: { cookie: `authjs.session-token=${jwt}` },
    })
  );

  assert.equal(token, "secret-token");
});

test("empty AUTH_SECRET falls back to NEXTAUTH_SECRET", () => {
  const { authConfig } = loadAuth({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ authenticated: true }) }),
    env: { AUTH_SECRET: "", NEXTAUTH_SECRET: "nextauth-fallback-secret" },
  });

  assert.equal(authConfig.secret, "nextauth-fallback-secret");
});

test("getServerAccessToken throws MissingSecret when neither auth secret is set", async () => {
  const jwt = await encodeAuthJwt({
    token: { accessToken: "secret-token" },
    secret: "ephemeral-test-secret",
    salt: "authjs.session-token",
  });
  const { authConfig, getServerAccessToken } = loadAuth({
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ authenticated: true }) }),
    getTokenImpl: realGetToken,
    env: { AUTH_SECRET: undefined },
  });

  assert.equal(authConfig.secret, undefined);
  await assert.rejects(
    getServerAccessToken(
      new Request("http://dashboard.test/api/controlplane/v1/summary", {
        headers: { cookie: `authjs.session-token=${jwt}` },
      })
    ),
    /Must pass `secret`/
  );
});

test("authorization rate limit blocks repeated attempts for the same forwarded client", async () => {
  let fetchCalls = 0;
  const { credentialsConfig, resetAuthRateLimitForTests } = loadAuth({
    fetchImpl: async () => {
      fetchCalls += 1;
      return { ok: false, status: 401 };
    },
  });
  resetAuthRateLimitForTests();

  const request = new Request("http://dashboard.test/api/auth/callback/credentials", {
    headers: {
      "x-forwarded-for": "198.51.100.99, 203.0.113.10",
    },
  });

  for (let i = 0; i < 10; i += 1) {
    await assert.rejects(
      credentialsConfig.authorize({ token: "bad-token" }, request),
      (error) => error.code === "invalid"
    );
  }

  assert.equal(fetchCalls, 10);
  await assert.rejects(
    credentialsConfig.authorize({ token: "bad-token" }, request),
    (error) => error.code === "rate_limited"
  );
  assert.equal(fetchCalls, 10);
});

test("authorization rate limit isolates different forwarded clients", async () => {
  let fetchCalls = 0;
  const { credentialsConfig, resetAuthRateLimitForTests } = loadAuth({
    fetchImpl: async () => {
      fetchCalls += 1;
      return { ok: false, status: 401 };
    },
  });
  resetAuthRateLimitForTests();

  const clientA = new Request("http://dashboard.test/api/auth/callback/credentials", {
    headers: { "x-forwarded-for": "198.51.100.99, 203.0.113.10" },
  });
  const clientB = new Request("http://dashboard.test/api/auth/callback/credentials", {
    headers: { "x-forwarded-for": "198.51.100.99, 203.0.113.11" },
  });

  for (let i = 0; i < 10; i += 1) {
    await assert.rejects(
      credentialsConfig.authorize({ token: "bad-token" }, clientA),
      (error) => error.code === "invalid"
    );
  }

  await assert.rejects(
    credentialsConfig.authorize({ token: "bad-token" }, clientA),
    (error) => error.code === "rate_limited"
  );
  await assert.rejects(
    credentialsConfig.authorize({ token: "bad-token" }, clientB),
    (error) => error.code === "invalid"
  );
  assert.equal(fetchCalls, 11);
});

test("authorization rate limit ignores spoofable leftmost X-Forwarded-For values", async () => {
  const { getAuthRateLimitKey } = loadAuth({
    fetchImpl: async () => ({ ok: true, status: 200 }),
  });

  assert.equal(
    getAuthRateLimitKey(new Request("http://dashboard.test", {
      headers: { "x-forwarded-for": " 1.1.1.1 , 203.0.113.12" },
    })),
    "ip:203.0.113.12"
  );
  assert.equal(
    getAuthRateLimitKey(new Request("http://dashboard.test", {
      headers: { "x-forwarded-for": "2.2.2.2, 203.0.113.12" },
    })),
    "ip:203.0.113.12"
  );
  assert.equal(
    getAuthRateLimitKey(new Request("http://dashboard.test", {
      headers: {
        "x-forwarded-for": " , ",
        "x-real-ip": "198.51.100.20",
      },
    })),
    "ip:unknown"
  );
  assert.equal(
    getAuthRateLimitKey(new Request("http://dashboard.test", {
      headers: {
        "x-real-ip": "198.51.100.21",
        "cf-connecting-ip": "198.51.100.22",
      },
    })),
    "ip:unknown"
  );
  assert.equal(getAuthRateLimitKey(), "ip:unknown");
});

test("authorization rate limit accepts IPv6 trusted hops", async () => {
  const { getAuthRateLimitKey } = loadAuth({
    fetchImpl: async () => ({ ok: true, status: 200 }),
  });

  assert.equal(
    getAuthRateLimitKey(new Request("http://dashboard.test", {
      headers: { "x-forwarded-for": "1.1.1.1, 2001:db8::7" },
    })),
    "ip:2001:db8::7"
  );
  assert.equal(
    getAuthRateLimitKey(new Request("http://dashboard.test", {
      headers: { "x-forwarded-for": "2001:db8::7, 2001:db8::8" },
    })),
    "ip:2001:db8::8"
  );
});

test("duplicate and whitespace-padded X-Forwarded-For entries keep the rightmost hop", async () => {
  const { getAuthRateLimitKey } = loadAuth({
    fetchImpl: async () => ({ ok: true, status: 200 }),
  });

  assert.equal(
    getAuthRateLimitKey(new Request("http://dashboard.test", {
      headers: { "x-forwarded-for": "  203.0.113.10 , , 203.0.113.10 , " },
    })),
    "ip:203.0.113.10"
  );
  assert.equal(
    getAuthRateLimitKey(new Request("http://dashboard.test", {
      headers: { "x-forwarded-for": "203.0.113.10, 203.0.113.11, 203.0.113.10" },
    })),
    "ip:203.0.113.10"
  );
});

test("rotating spoofed X-Forwarded-For prefixes cannot bypass the rate limit", async () => {
  let fetchCalls = 0;
  const { credentialsConfig, resetAuthRateLimitForTests } = loadAuth({
    fetchImpl: async () => {
      fetchCalls += 1;
      return { ok: false, status: 401 };
    },
  });
  resetAuthRateLimitForTests();

  for (let i = 0; i < 10; i += 1) {
    const request = new Request("http://dashboard.test/api/auth/callback/credentials", {
      headers: { "x-forwarded-for": `10.9.9.${i}, 203.0.113.10` },
    });
    await assert.rejects(
      credentialsConfig.authorize({ token: "bad-token" }, request),
      (error) => error.code === "invalid"
    );
  }

  const throttled = new Request("http://dashboard.test/api/auth/callback/credentials", {
    headers: { "x-forwarded-for": "172.16.0.1, 203.0.113.10" },
  });
  await assert.rejects(
    credentialsConfig.authorize({ token: "bad-token" }, throttled),
    (error) => error.code === "rate_limited"
  );
  assert.equal(fetchCalls, 10);
});

test("AUTH_TRUSTED_PROXY_HOPS controls which X-Forwarded-For entry is trusted", async () => {
  const { getAuthRateLimitKey } = loadAuth({
    fetchImpl: async () => ({ ok: true, status: 200 }),
    env: { AUTH_TRUSTED_PROXY_HOPS: "2" },
  });

  assert.equal(
    getAuthRateLimitKey(new Request("http://dashboard.test", {
      headers: { "x-forwarded-for": "1.1.1.1, 203.0.113.10, 10.0.0.1" },
    })),
    "ip:203.0.113.10"
  );
  assert.equal(
    getAuthRateLimitKey(new Request("http://dashboard.test", {
      headers: { "x-forwarded-for": "203.0.113.10" },
    })),
    "ip:unknown"
  );
});

test("untrusted proxy configurations fall back to the shared unknown bucket", async () => {
  for (const value of ["0", "not-a-number", "-1"]) {
    const { getAuthRateLimitKey } = loadAuth({
      fetchImpl: async () => ({ ok: true, status: 200 }),
      env: { AUTH_TRUSTED_PROXY_HOPS: value },
    });

    assert.equal(
      getAuthRateLimitKey(new Request("http://dashboard.test", {
        headers: { "x-forwarded-for": "1.1.1.1, 203.0.113.12" },
      })),
      "ip:unknown"
    );
  }
});

test("AUTH_TRUSTED_PROXY_HOPS=0 is treated as a deliberate no-proxy setting", () => {
  const warnings = [];
  const { checkAuthRateLimit, resetAuthRateLimitForTests } = loadAuth({
    fetchImpl: async () => ({ ok: true, status: 200 }),
    consoleImpl: { ...console, warn: (message) => warnings.push(message) },
    env: { AUTH_TRUSTED_PROXY_HOPS: "0" },
  });
  resetAuthRateLimitForTests();

  const request = new Request("http://dashboard.test/api/auth/callback/credentials", {
    headers: { "x-forwarded-for": "203.0.113.10" },
  });
  checkAuthRateLimit(request);
  checkAuthRateLimit(request);

  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /AUTH_TRUSTED_PROXY_HOPS is 0/);
  assert.doesNotMatch(warnings[0], /invalid/);
});

test("non-IP trusted hop values fall back to the shared unknown bucket", () => {
  const warnings = [];
  const { checkAuthRateLimit, getAuthRateLimitKey, resetAuthRateLimitForTests } = loadAuth({
    fetchImpl: async () => ({ ok: true, status: 200 }),
    consoleImpl: { ...console, warn: (message) => warnings.push(message) },
  });
  resetAuthRateLimitForTests();

  const request = new Request("http://dashboard.test/api/auth/callback/credentials", {
    headers: { "x-forwarded-for": "203.0.113.10, not-an-ip" },
  });
  assert.equal(getAuthRateLimitKey(request), "ip:unknown");
  checkAuthRateLimit(request);
  checkAuthRateLimit(request);

  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /not a valid IP address/);
});

test("checkAuthRateLimit warns once when AUTH_TRUSTED_PROXY_HOPS is invalid", () => {
  const warnings = [];
  const { checkAuthRateLimit, resetAuthRateLimitForTests } = loadAuth({
    fetchImpl: async () => ({ ok: true, status: 200 }),
    consoleImpl: { ...console, warn: (message) => warnings.push(message) },
    env: { AUTH_TRUSTED_PROXY_HOPS: "bogus" },
  });
  resetAuthRateLimitForTests();

  const request = new Request("http://dashboard.test/api/auth/callback/credentials", {
    headers: { "x-forwarded-for": "1.1.1.1, 203.0.113.10" },
  });
  checkAuthRateLimit(request);
  checkAuthRateLimit(request);

  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /AUTH_TRUSTED_PROXY_HOPS/);
});

test("checkAuthRateLimit warns once when X-Forwarded-For is missing or short", () => {
  const warnings = [];
  const { checkAuthRateLimit, resetAuthRateLimitForTests } = loadAuth({
    fetchImpl: async () => ({ ok: true, status: 200 }),
    consoleImpl: { ...console, warn: (message) => warnings.push(message) },
  });
  resetAuthRateLimitForTests();

  const request = new Request("http://dashboard.test/api/auth/callback/credentials");
  const result = checkAuthRateLimit(request);
  checkAuthRateLimit(request);

  assert.equal(result.allowed, true);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /X-Forwarded-For/);
});

test("empty token does not consume rate-limit budget", async () => {
  let fetchCalls = 0;
  const { credentialsConfig, resetAuthRateLimitForTests } = loadAuth({
    fetchImpl: async () => {
      fetchCalls += 1;
      return { ok: true, status: 200, json: async () => ({ authenticated: true }) };
    },
  });
  resetAuthRateLimitForTests();

  const request = new Request("http://dashboard.test/api/auth/callback/credentials", {
    headers: { "x-forwarded-for": "203.0.113.10" },
  });

  for (let i = 0; i < 20; i += 1) {
    assert.equal(await credentialsConfig.authorize({ token: " " }, request), null);
  }

  const user = await credentialsConfig.authorize({ token: "secret-token" }, request);
  assert.equal(user.id, "admin");
  assert.equal(fetchCalls, 1);
});

test("auth logger suppresses expected credential failures but keeps network and plain errors", async () => {
  const invalidLogs = [];
  const invalidConsole = {
    debug: () => {},
    error: (...args) => invalidLogs.push(args),
    log: () => {},
    warn: () => {},
  };
  const {
    authConfig: invalidAuthConfig,
    credentialsConfig: invalidCredentialsConfig,
  } = loadAuth({
    consoleImpl: invalidConsole,
    fetchImpl: async () => ({
      ok: false,
      status: 401,
    }),
  });

  await assert.rejects(
    invalidCredentialsConfig.authorize({ token: "bad-token" }),
    (error) => {
      invalidAuthConfig.logger.error(error);
      return error.code === "invalid";
    }
  );
  assert.equal(invalidLogs.length, 0);

  const networkLogs = [];
  const networkConsole = {
    debug: () => {},
    error: (...args) => networkLogs.push(args),
    log: () => {},
    warn: () => {},
  };
  const {
    authConfig: networkAuthConfig,
    credentialsConfig: networkCredentialsConfig,
  } = loadAuth({
    consoleImpl: networkConsole,
    fetchImpl: async () => {
      throw new Error("upstream unavailable");
    },
  });

  await assert.rejects(
    networkCredentialsConfig.authorize({ token: "secret-token" }),
    (error) => {
      networkAuthConfig.logger.error(error);
      return error.code === "network";
    }
  );
  assert.ok(networkLogs.length > 0);

  const plainLogs = [];
  const plainConsole = {
    debug: () => {},
    error: (...args) => plainLogs.push(args),
    log: () => {},
    warn: () => {},
  };
  const { authConfig: plainAuthConfig } = loadAuth({
    consoleImpl: plainConsole,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
    }),
  });

  plainAuthConfig.logger.error(new Error("plain failure"));
  assert.ok(plainLogs.length > 0);
});
