import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function readSource(relativePath) {
  return readFileSync(resolve(root, relativePath), "utf8");
}

function flattenMessageKeys(value, prefix = "", keys = []) {
  for (const [key, child] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (child && typeof child === "object" && !Array.isArray(child)) {
      flattenMessageKeys(child, path, keys);
    } else {
      keys.push(path);
    }
  }
  return keys;
}

function readSourcesUnder(relativeDir) {
  const base = resolve(root, relativeDir);
  const files = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir)) {
      const fullPath = resolve(dir, entry);
      const stat = statSync(fullPath);
      if (stat.isDirectory()) {
        visit(fullPath);
      } else if (/\.(tsx?|jsx?)$/.test(entry)) {
        files.push({
          path: fullPath.slice(root.length + 1),
          source: readFileSync(fullPath, "utf8"),
        });
      }
    }
  };
  visit(base);
  return files;
}

test("root app entrypoint redirects straight to the localized login page", () => {
  const source = readSource("src/app/page.tsx");
  assert.match(
    source,
    /redirect\(`\/\$\{routing\.defaultLocale\}\/login`\)/,
    "src/app/page.tsx must redirect directly to the default-locale login page"
  );
});

test("legacy root provider module was removed", () => {
  assert.equal(
    existsSync(resolve(root, "src/app/providers.tsx")),
    false,
    "the legacy duplicate root provider module should be removed"
  );
  assert.equal(
    existsSync(resolve(root, "src/app/[locale]/(dashboard)/locale-layout-client.tsx")),
    true,
    "the dashboard locale provider module should remain after removing the legacy root provider module"
  );
});

test("root layout passes proxy nonce into the theme bootstrap script", () => {
  const source = readSource("src/app/layout.tsx");
  assert.match(source, /\(await headers\(\)\)\.get\("x-nonce"\)/);
  assert.match(source, /<ThemeProvider[^>]*nonce=\{nonce\}/s);
});

test("production start script prepares standalone assets and validates auth secret", () => {
  const packageJson = JSON.parse(readSource("package.json"));
  const source = readSource("scripts/start-standalone.mjs");

  assert.equal(packageJson.scripts.start, "node scripts/start-standalone.mjs");
  assert.match(source, /\.next", "static"/);
  assert.match(source, /standaloneDir, "\.next", "static"/);
  assert.match(source, /"public"/);
  assert.match(source, /AUTH_SECRET/);
  assert.match(source, /NEXTAUTH_SECRET/);
  assert.match(source, /AUTH_TRUST_HOST/);
});

test("localized message catalogs stay structurally aligned", () => {
  const en = JSON.parse(readSource("src/messages/en.json"));
  const zh = JSON.parse(readSource("src/messages/zh.json"));
  const enKeys = flattenMessageKeys(en).sort();
  const zhKeys = flattenMessageKeys(zh).sort();

  assert.deepEqual(
    zhKeys.filter((key) => !enKeys.includes(key)),
    [],
    "zh messages must not define keys missing from en"
  );
  assert.deepEqual(
    enKeys.filter((key) => !zhKeys.includes(key)),
    [],
    "zh messages must include every en message key"
  );
  assert.equal(en.actions.cancel, "Cancel");
  assert.equal(zh.actions.cancel, "取消");
});

test("localized overview deep link is routable", () => {
  assert.equal(
    existsSync(resolve(root, "src/app/[locale]/(dashboard)/overview/page.tsx")),
    true,
    "/:locale/overview must resolve because dashboard navigation and login link to it"
  );
});

test("mock-only and duplicate dashboard entry points are removed", () => {
  for (const removedPath of [
    "src/app/[locale]/(dashboard)/settings/alerts/page.tsx",
    "src/components/dashboard/create-gateway-dialog.tsx",
    "src/components/dashboard/create-route-dialog.tsx",
  ]) {
    assert.equal(
      existsSync(resolve(root, removedPath)),
      false,
      `${removedPath} should stay removed until backed by real API capability`
    );
  }
});

test("diagnostics page does not keep dead imports around the issue table", () => {
  const source = readSource("src/app/[locale]/(dashboard)/diagnostics/page.tsx");
  assert.doesNotMatch(
    source,
    /import\s+(?:type\s+)?\{[^}]*\bDiagnosticIssue\b[^}]*\}\s+from\s+"@\/lib\/admin-models";?/,
    'diagnostics page should not import DiagnosticIssue from "@/lib/admin-models"'
  );
});

test("dashboard hooks use the published admin API surface", () => {
  const source = readSource("src/hooks/use-api.ts");
  for (const staleEndpoint of [
    "/v1/gateways",
    "/v1/backend-tls",
    "/v1/diagnostics",
  ]) {
    assert.doesNotMatch(
      source,
      new RegExp(JSON.stringify(staleEndpoint).slice(1, -1).replaceAll("/", "\\/")),
      `${staleEndpoint} is not a published admin endpoint`
    );
  }
});

test("dashboard API proxy strips response headers made invalid by body rewriting", () => {
  // Proxy header stripping is now centralized in src/lib/proxy-headers.ts
  const source = readSource("src/lib/proxy-headers.ts");
  assert.match(
    source,
    /content-length/i,
    "proxy-headers.ts must explicitly handle content-length"
  );
  assert.match(
    source,
    /PROXY_STRIP_HEADERS/,
    "proxy-headers.ts must define a strip list"
  );
  assert.match(
    source,
    /PROXY_FORWARD_HEADERS/,
    "proxy-headers.ts must define a forward whitelist"
  );
});

test("dashboard BFF keeps bearer token server-side", () => {
  const authSource = readSource("src/lib/auth.ts");
  assert.match(
    authSource,
    /getServerAccessToken/,
    "auth helper must expose a server-side token accessor for BFF routes"
  );
  assert.match(
    authSource,
    /getToken\(/,
    "server-side token accessor must read from the Auth.js JWT"
  );
  assert.doesNotMatch(
    authSource,
    /session\.user\.token\s*=/,
    "session callback must not copy the bearer token into the browser session"
  );

  for (const route of [
    "src/app/api/controlplane/[[...slug]]/route.ts",
    "src/app/api/dataplane/[[...slug]]/route.ts",
    "src/app/api/search/route.ts",
    "src/app/api/chatbot/chat/route.ts",
  ]) {
    const source = readSource(route);
    assert.match(source, /getServerAccessToken/, `${route} must use the server-side token helper`);
    assert.doesNotMatch(source, /session\.user\.token/, `${route} must not read the public session token`);
  }

  for (const route of [
    "src/app/api/controlplane/[[...slug]]/route.ts",
    "src/app/api/dataplane/[[...slug]]/route.ts",
  ]) {
    const source = readSource(route);
    assert.match(source, /buildAuthCacheScope/, `${route} must scope GET cache keys by auth`);
    assert.match(source, /buildCacheKey\([^)]*cacheScope/, `${route} must pass the auth scope into cache keys`);
  }
});

test("login redirects only after explicit sign-in success", () => {
  const source = readSource("src/app/[locale]/login/page.tsx");
  assert.match(
    source,
    /const signedIn = result\?\.ok === true && !result\.error;/,
    "login must require an explicit ok:true signIn result without an auth error"
  );
  assert.match(
    source,
    /if \(!signedIn\) \{/,
    "login must treat missing, ambiguous, or ok:false signIn results as failures"
  );
  assert.match(
    source,
    /router\.push\(`\/\$\{locale\}\/overview`\)/,
    "login should still navigate to overview after explicit success"
  );
});

test("AGENTS documents the current auth and routing behavior", () => {
  const source = readSource("AGENTS.md");
  assert.match(
    source,
    /Proxy \(`src\/proxy\.ts`\) excludes `\/api`, `\/healthz`, `\/_next`, `\/_vercel`, and static files from i18n routing\./,
    "AGENTS must point contributors at the active proxy entry point with the maintained routing guidance"
  );
  assert.match(
    source,
    /Root `\/` redirects to `\/\{defaultLocale\}\/login`\./,
    "AGENTS must describe the root redirect users actually hit"
  );
  assert.match(
    source,
    /Network errors or timeouts during verification deny login\./,
    "AGENTS must describe the current auth verification failure mode"
  );
  assert.match(
    source,
    /Login page lives at `\/\{locale\}\/login` and uses locale-specific messages via the locale-specific layout\./,
    "AGENTS must describe the localized login route contributors should maintain"
  );
  assert.doesNotMatch(
    source,
    /Fail-open/,
    "AGENTS must not describe auth verification as fail-open anymore"
  );
  assert.doesNotMatch(
    source,
    /src\/middleware\.ts/,
    "AGENTS must not refer contributors to the removed middleware entry point"
  );
  assert.doesNotMatch(
    source,
    /Middleware \(`src\/proxy\.ts`\)/,
    "AGENTS must use the current proxy wording rather than stale middleware terminology"
  );
  assert.doesNotMatch(
    source,
    /Login page at `\/login` is \*\*outside\*\* the locale layout/,
    "AGENTS must not describe the login page as non-localized"
  );
});

test("legacy dataplane nodes requests are routed to the published nodes endpoint", () => {
  const source = readSource("src/app/api/dataplane/[[...slug]]/route.ts");
  assert.match(
    source,
    /CONTROLPLANE_TARGET/,
    "legacy /api/dataplane/v1/nodes requests need a controlplane target"
  );
  assert.match(
    source,
    /slug === "\/v1\/nodes"/,
    "legacy /api/dataplane/v1/nodes must be detected explicitly"
  );
  assert.match(
    source,
    /target: CONTROLPLANE_TARGET, path: "\/v1\/nodes"/,
    "legacy /api/dataplane/v1/nodes must proxy to controlplane /v1/nodes"
  );
});

test("dataplane summary auth mismatches degrade through the BFF instead of surfacing a 401", () => {
  const source = readSource("src/app/api/dataplane/[[...slug]]/route.ts");
  assert.match(
    source,
    /slug === "\/v1\/summary"/,
    "dataplane proxy must detect the summary endpoint explicitly"
  );
  assert.match(
    source,
    /response\.status === 401 \|\| response\.status === 403/,
    "dataplane summary compatibility must handle upstream 401/403 responses"
  );
  assert.match(
    source,
    /availability/,
    "dataplane summary compatibility must emit an availability marker"
  );
  assert.match(
    source,
    /degraded/,
    "dataplane summary compatibility must mark the payload as degraded"
  );
});

test("legacy controlplane dashboard endpoints are served by compatibility handlers", () => {
  const source = readSource("src/app/api/controlplane/[[...slug]]/route.ts");
  for (const legacyEndpoint of [
    "/v1/gateways",
    "/v1/backend-tls",
    "/v1/diagnostics",
  ]) {
    assert.match(
      source,
      new RegExp(JSON.stringify(legacyEndpoint).slice(1, -1).replaceAll("/", "\\/")),
      `${legacyEndpoint} must be handled for already-loaded dashboard bundles`
    );
  }
  assert.match(
    source,
    /legacyControlplanePayload/,
    "legacy controlplane endpoints must rewrite published admin payloads"
  );
});

test("dashboard capability hook uses the published controlplane capability endpoint", () => {
  const hookSource = readSource("src/hooks/use-api/use-summary.ts");
  assert.match(
    hookSource,
    /dashboard\/capabilities/,
    "dashboard capability hook must use /v1/dashboard/capabilities"
  );
  const barrelSource = readSource("src/hooks/use-api.ts");
  assert.match(
    barrelSource,
    /useDashboardCapabilities/,
    "dashboard capability hook must be exported from the public hook barrel"
  );
});

test("auto refresh control is wired into live dashboard query polling", () => {
  const helperSource = readSource("src/hooks/use-api/use-live-refetch-interval.ts");
  const topBarSource = readSource("src/components/dashboard/top-bar-actions.tsx");

  assert.match(helperSource, /refreshEnabledAtom/, "live query helper must read the shared refresh toggle");
  assert.match(helperSource, /if \(!refreshEnabled\) return false/, "disabled refresh must stop polling intervals");
  assert.match(helperSource, /document\.hidden/, "live query helper must still avoid hidden-tab polling");
  assert.match(helperSource, /query\.state\.error/, "live query helper must preserve error backoff behavior");
  assert.match(topBarSource, /refreshEnabledAtom/, "top bar refresh control must update the same atom");

  for (const hookPath of [
    "src/hooks/use-api/use-gateways.ts",
    "src/hooks/use-api/use-resources.ts",
    "src/hooks/use-api/use-summary.ts",
    "src/hooks/use-api/use-circuit-breaker.ts",
    "src/hooks/use-api/use-backends.ts",
  ]) {
    const source = readSource(hookPath);
    assert.match(source, /useLiveRefetchInterval/, `${hookPath} must honor the refresh toggle`);
  }
});

test("dashboard client surfaces import concrete hook modules instead of the hook barrel", () => {
  for (const rootDir of [
    "src/app/[locale]/(dashboard)",
    "src/components/dashboard",
    "src/components/resources",
    "src/components/ai",
  ]) {
    for (const { path, source } of readSourcesUnder(rootDir)) {
      assert.doesNotMatch(
        source,
        /from\s+"@\/hooks\/use-api";/,
        `${path} must import from concrete hook modules to avoid shared chunk coupling`
      );
    }
  }
});

test("sidebar navigation is plugin-driven instead of hard-coded optional modules", () => {
  const source = readSource("src/components/dashboard/sidebar-nav.tsx");
  assert.doesNotMatch(
    source,
    /const navItems = \[/,
    "sidebar nav must stop hard-coding optional AI and Wasm entries"
  );
  assert.match(source, /getEnabledNavItems/, "sidebar nav must read plugin nav registrations");
  assert.match(source, /useDashboardCapabilities/, "sidebar nav must filter by runtime capabilities");
  assert.match(source, /navGroups/, "sidebar nav must group enabled plugin entries");
  assert.match(source, /nav\.groups\.\$\{group\.id\}/, "sidebar nav group headings must be localized");
  assert.match(source, /isActivePath/, "sidebar nav must use explicit route-boundary active matching");
  assert.match(source, /prefetch=\{false\}/, "sidebar nav must disable viewport route prefetch for always-visible links");
  assert.match(source, /queryPrewarm=\{false\}/, "sidebar nav must disable query prewarm for always-visible links");
  assert.match(source, /export function MobileSidebarNav/, "sidebar nav must expose a mobile trigger for the top bar");
  assert.match(source, /overflow-y-auto/, "sidebar nav must scroll long grouped navigation lists");
  assert.doesNotMatch(source, /pathname\.includes/, "sidebar nav must not use broad substring matching for active state");
  assert.doesNotMatch(source, /<div className="flex md:hidden">/, "sidebar nav must not render a mobile trigger as a main layout sibling");
});

test("core dashboard pages use shared state surfaces instead of raw exception blocks", () => {
  const stateSource = readSource("src/components/dashboard/page-state.tsx");
  assert.match(stateSource, /PageStateCard/, "shared page state card must exist");
  assert.match(stateSource, /EmptyTableRow/, "shared empty table row must exist");

  for (const page of [
    "src/app/[locale]/(dashboard)/backends/page.tsx",
    "src/app/[locale]/(dashboard)/gateways/page.tsx",
    "src/app/[locale]/(dashboard)/routes/page.tsx",
    "src/app/[locale]/(dashboard)/nodes/page.tsx",
    "src/app/[locale]/(dashboard)/diagnostics/page.tsx",
  ]) {
    const source = readSource(page);
    assert.match(source, /PageStateCard/, `${page} must use the shared error state`);
    assert.doesNotMatch(source, /Failed to load (gateways|routes|nodes|diagnostics)/, `${page} must not render raw load exceptions`);
  }

  for (const page of [
    "src/app/[locale]/(dashboard)/backends/page.tsx",
    "src/app/[locale]/(dashboard)/gateways/page.tsx",
    "src/app/[locale]/(dashboard)/routes/page.tsx",
    "src/app/[locale]/(dashboard)/nodes/page.tsx",
  ]) {
    const source = readSource(page);
    assert.match(source, /EmptyTableRow/, `${page} must use the shared empty table state`);
  }
});

test("backends page exposes published backend and service catalog admin APIs", () => {
  const pageSource = readSource("src/app/[locale]/(dashboard)/backends/page.tsx");
  const hookSource = readSource("src/hooks/use-api/use-backends.ts");
  const barrelSource = readSource("src/hooks/use-api.ts");
  const registrySource = readSource("src/plugins/registry.ts");
  const searchRouteSource = readSource("src/app/api/search/route.ts");

  assert.match(pageSource, /useBackends/, "backends page must use the shared backends hook");
  assert.match(pageSource, /StatusBadge/, "backends page must render normalized health status");
  assert.match(hookSource, /"\/v1\/backends"/, "backends hook must use the published backends endpoint");
  assert.match(hookSource, /all:\s*"true"/, "backends hook must request all backends explicitly");
  assert.match(hookSource, /"\/v1\/service-catalog"/, "backends hook must enrich rows from service catalog");
  assert.match(barrelSource, /useBackends/, "backends hook must be exported from the hook barrel");
  assert.match(registrySource, /href: "\/backends"/, "plugin registry must expose the backends nav item");
  assert.match(searchRouteSource, /\/v1\/backends\?all=true/, "global search must include backend clusters");
});

test("dashboard route pages do not render raw load exception strings", () => {
  for (const { path, source } of readSourcesUnder("src/app/[locale]/(dashboard)")) {
    assert.doesNotMatch(source, /Failed to load/, `${path} must use shared load failure state instead of raw exception text`);
  }
});

test("dashboard pages use client-side router navigation instead of full reloads", () => {
  for (const { path, source } of readSourcesUnder("src/app/[locale]/(dashboard)")) {
    assert.doesNotMatch(source, /window\.location\.href/, `${path} must not force a full page reload`);
    assert.doesNotMatch(source, /\balert\(/, `${path} must not show blocking browser alert dialogs`);
  }
});

test("dashboard links use shared localized navigation instead of manual locale hrefs", () => {
  for (const rootDir of [
    "src/app/[locale]/(dashboard)",
    "src/components/dashboard",
  ]) {
    for (const { path, source } of readSourcesUnder(rootDir)) {
      assert.doesNotMatch(
        source,
        /href=\{`\/\$\{locale\}\//,
        `${path} must use LocalizedLink or localizeDashboardPath instead of manual locale hrefs`
      );
    }
  }
});

test("dashboard locale layout installs the capability provider", () => {
  const layoutSource = readSource("src/app/[locale]/(dashboard)/locale-layout-client.tsx");
  assert.match(
    layoutSource,
    /DashboardCapabilitiesProvider/,
    "dashboard locale layout must provide dashboard capabilities"
  );

  const providerSource = readSource("src/components/dashboard/dashboard-capabilities-provider.tsx");
  assert.match(
    providerSource,
    /usePathname/,
    "capability provider must scope capability fetching to dashboard routes"
  );
  assert.match(
    providerSource,
    /enabled:\s*enabled|useDashboardCapabilities\(isDashboardRoute\)/,
    "capability provider must avoid fetching capabilities on non-dashboard routes"
  );
  assert.match(
    providerSource,
    /mergeDashboardCapabilities\(query\.data\)/,
    "capability provider must merge remote capabilities over defaults so older admin APIs do not hide new core routes"
  );
});

test("representative dashboard pages stop using raw non-localized navigation targets", () => {
  const gatewayListSource = readSource("src/app/[locale]/(dashboard)/gateways/page.tsx");
  const gatewayDetailSource = readSource(
    "src/app/[locale]/(dashboard)/gateways/[namespace]/[name]/page.tsx"
  );
  const routesSource = readSource("src/app/[locale]/(dashboard)/routes/page.tsx");
  const routeDetailSource = readSource(
    "src/app/[locale]/(dashboard)/routes/[kind]/[namespace]/[name]/page.tsx"
  );
  const referenceGrantsSource = readSource("src/app/[locale]/(dashboard)/reference-grants/page.tsx");
  const referenceGrantDetailSource = readSource(
    "src/app/[locale]/(dashboard)/reference-grants/[namespace]/[name]/page.tsx"
  );
  const backendTlsSource = readSource("src/app/[locale]/(dashboard)/backend-tls/page.tsx");
  const backendTlsDetailSource = readSource(
    "src/app/[locale]/(dashboard)/backend-tls/[namespace]/[name]/page.tsx"
  );
  const observabilitySource = readSource("src/app/[locale]/(dashboard)/observability/page.tsx");
  const aiServicesSource = readSource("src/app/[locale]/(dashboard)/ai/services/page.tsx");
  const aiTokenPoliciesSource = readSource("src/app/[locale]/(dashboard)/ai/token-policies/page.tsx");
  function assertUsesLocalizedLink(source, label) {
    assert.match(source, /LocalizedLink/, `${label} must use LocalizedLink`);
    assert.doesNotMatch(
      source,
      /import\s+Link\s+from\s+"next\/link";?/,
      `${label} must not import raw next/link`
    );
  }

  function assertUsesLocalizedRouter(source, label, barePushPattern, barePushMessage) {
    assert.match(
      source,
      /useLocalizedDashboardRouter/,
      `${label} must use the localized router wrapper`
    );
    assert.match(
      source,
      /const \{ push \} = useLocalizedDashboardRouter\(\)/,
      `${label} must destructure push from the localized router wrapper`
    );
    assert.doesNotMatch(source, barePushPattern, barePushMessage);
  }

  assertUsesLocalizedLink(gatewayListSource, "gateway list");
  assertUsesLocalizedLink(gatewayDetailSource, "gateway detail page");
  assertUsesLocalizedRouter(
    gatewayDetailSource,
    "gateway detail page",
    /router\.push\("\/gateways"\)/,
    "gateway delete flow must not push a bare /gateways path"
  );

  assertUsesLocalizedLink(routesSource, "routes list");
  assertUsesLocalizedLink(routeDetailSource, "route detail page");
  assertUsesLocalizedRouter(
    routeDetailSource,
    "route detail page",
    /router\.push\("\/routes"\)/,
    "route delete flow must not push a bare /routes path"
  );

  assertUsesLocalizedLink(referenceGrantsSource, "reference grants list");
  assertUsesLocalizedLink(referenceGrantDetailSource, "reference grant detail page");
  assertUsesLocalizedRouter(
    referenceGrantDetailSource,
    "reference grant detail page",
    /router\.push\("\/reference-grants"\)/,
    "reference grant delete flow must not push a bare /reference-grants path"
  );

  assertUsesLocalizedLink(backendTlsSource, "backend TLS list");
  assertUsesLocalizedLink(backendTlsDetailSource, "backend TLS detail page");
  assertUsesLocalizedRouter(
    backendTlsDetailSource,
    "backend TLS detail page",
    /router\.push\("\/backend-tls"\)/,
    "backend TLS delete flow must not push a bare /backend-tls path"
  );

  assertUsesLocalizedLink(observabilitySource, "observability page");
  assert.match(
    observabilitySource,
    /<a href="\/grafana-dashboard\.json" download>/,
    "observability page must keep the plain /grafana-dashboard.json download anchor"
  );
  assert.doesNotMatch(
    observabilitySource,
    /LocalizedLink href="\/grafana-dashboard\.json"/,
    "observability page must not localize the Grafana dashboard download anchor"
  );

  assertUsesLocalizedLink(aiServicesSource, "AI services page");
  assertUsesLocalizedLink(aiTokenPoliciesSource, "AI token policies page");
});

test("shared dashboard navigation surfaces prewarm approved hotspots without changing navigation contracts", () => {
  const prewarmSource = readSource("src/lib/dashboard-query-prewarm.ts");
  const linkSource = readSource("src/components/dashboard/localized-link.tsx");
  const routerSource = readSource("src/lib/use-localized-dashboard-router.ts");
  const searchSource = readSource("src/components/dashboard/global-search.tsx");

  assert.match(
    prewarmSource,
    /getDashboardQueryPrewarmTargets/,
    "dashboard query prewarm helper must consume the explicit hotspot matcher"
  );
  assert.match(
    prewarmSource,
    /queryClient\.prefetchQuery/,
    "dashboard query prewarm helper must warm the existing React Query cache"
  );

  assert.match(
    linkSource,
    /useQueryClient/,
    "LocalizedLink must have access to the shared query client for prewarm"
  );
  assert.match(
    linkSource,
    /import\("@\/lib\/dashboard-query-prewarm"\)/,
    "LocalizedLink must lazy-load query prewarm work after early-intent events"
  );
  assert.doesNotMatch(
    linkSource,
    /import\s+\{\s*prewarmDashboardQueries\s*\}\s+from\s+"@\/lib\/dashboard-query-prewarm"/,
    "LocalizedLink must not statically import dashboard query prewarm into the shared shell"
  );
  assert.match(
    linkSource,
    /requestIdleCallback/,
    "LocalizedLink must defer query prewarm until idle time when available"
  );
  assert.match(
    linkSource,
    /router\.prefetch\(localizedHref\)/,
    "LocalizedLink must prefetch route code for localized dashboard hrefs"
  );
  assert.match(
    linkSource,
    /onMouseEnter/,
    "LocalizedLink must wire a hover prewarm entry point"
  );
  assert.match(
    linkSource,
    /onFocus/,
    "LocalizedLink must wire a focus prewarm entry point"
  );
  assert.match(
    linkSource,
    /queryPrewarm/,
    "LocalizedLink must expose independent query prewarm control"
  );
  assert.doesNotMatch(
    linkSource,
    /if\s*\(\s*prefetch\s*===\s*false\s*\)\s*return;?/,
    "LocalizedLink must not couple query prewarm to prefetch=false"
  );
  assert.match(
    linkSource,
    /setTimeout\(/,
    "LocalizedLink must debounce hover-triggered prewarm instead of firing immediately on every hover"
  );
  assert.match(
    linkSource,
    /clearTimeout/,
    "LocalizedLink must clear pending hover timers during hover cancellation and cleanup"
  );
  assert.match(
    linkSource,
    /onMouseLeave/,
    "LocalizedLink must wire pointer-leave cleanup for delayed hover prewarm"
  );
  assert.match(
    linkSource,
    /prewarmedHrefRef\.current === localizedHref/,
    "LocalizedLink must suppress duplicate manual prewarm for the same mounted href"
  );
  assert.match(
    linkSource,
    /onFocus=\{\(event\)\s*=>\s*\{\s*handlePrewarm\(\);\s*onFocus\?\.\(event\);\s*\}\}/,
    "LocalizedLink must keep focus-triggered prewarm immediate instead of delaying it behind hover intent"
  );

  assert.doesNotMatch(
    routerSource,
    /useQueryClient|prewarmDashboardQueries/,
    "useLocalizedDashboardRouter must keep data prewarm out of the synchronous imperative navigation path"
  );
  assert.match(
    routerSource,
    /\(href: string, options\?: Parameters<typeof router\.prefetch>\[1\]\)/,
    "useLocalizedDashboardRouter must preserve the typed prefetch options signature"
  );
  assert.match(
    routerSource,
    /router\.prefetch\(localizedHref, options\)/,
    "useLocalizedDashboardRouter must still forward localized prefetch options into Next.js"
  );

  assert.match(
    searchSource,
    /startTransition/,
    "GlobalSearch must wrap result navigation in a transition"
  );
  assert.match(
    searchSource,
    /const \{ push \} = useLocalizedDashboardRouter\(\)/,
    "GlobalSearch must reuse the shared localized router wrapper for navigation"
  );
  assert.match(
    searchSource,
    /backendDebounceRef[\s\S]*setTimeout/,
    "GlobalSearch must debounce backend search requests explicitly"
  );
  assert.doesNotMatch(
    searchSource,
    /void prefetch\(/,
    "GlobalSearch must not prefetch result targets on hover, focus, or click"
  );
  assert.match(
    searchSource,
    /query === typedQuery/,
    "GlobalSearch must gate result interaction until debounced and typed queries are aligned"
  );
});

test("optional dashboard feature groups are gated by dedicated layouts", () => {
  for (const routePath of [
    "src/app/[locale]/(dashboard)/ai/overview/layout.tsx",
    "src/app/[locale]/(dashboard)/ai/services/layout.tsx",
    "src/app/[locale]/(dashboard)/ai/token-policies/layout.tsx",
    "src/app/[locale]/(dashboard)/ai/cost/layout.tsx",
    "src/app/[locale]/(dashboard)/ai/traces/layout.tsx",
    "src/app/[locale]/(dashboard)/ai/usage/layout.tsx",
    "src/app/[locale]/(dashboard)/wasm/plugins/layout.tsx",
    "src/app/[locale]/(dashboard)/chatbot/layout.tsx",
  ]) {
    assert.equal(
      existsSync(resolve(root, routePath)),
      true,
      `${routePath} must exist to gate disabled feature routes without 404s`
    );
  }
});

test("backend TLS and reference grant forms adopt the shared shell", () => {
  for (const [routePath, backHref] of [
    ["src/components/resources/backendtls-form.tsx", "/backend-tls"],
    ["src/components/resources/referencegrant-form.tsx", "/reference-grants"],
  ]) {
    const source = readSource(routePath);
    assert.match(source, /ResourceEditorShell/, `${routePath} must use the shared shell`);
    assert.match(
      source,
      new RegExp(`<ResourceEditorShell[\\s\\S]*backHref="${backHref}"`),
      `${routePath} must delegate localized back/cancel links through the shared shell`
    );
    assert.doesNotMatch(
      source,
      /LocalizedLink/,
      `${routePath} should delegate LocalizedLink wiring to the shared shell instead of mentioning it locally`
    );
    assert.doesNotMatch(
      source,
      /window\\.history\\.back\(/,
      `${routePath} must not use window.history.back`
    );
  }
});

test("HTTPRoute form adopts the shared dual-mode editor shell", () => {
  const httpRouteFormSource = readSource("src/components/resources/httproute-form.tsx");

  assert.match(
    httpRouteFormSource,
    /import\s+\{\s*RouteFormShell\s*\}\s+from\s+"\.\/route-form-skeleton";?/,
    "HTTPRoute form must import the shared route form shell"
  );
  assert.match(
    httpRouteFormSource,
    /<RouteFormShell[\s\S]*resourcePath="httproute"/,
    "HTTPRoute form must render through the shared route form shell"
  );
  assert.doesNotMatch(
    httpRouteFormSource,
    /LocalizedLink/,
    "HTTPRoute form should delegate LocalizedLink wiring to the shared shell instead of mentioning it locally"
  );
  assert.doesNotMatch(
    httpRouteFormSource,
    /window\.history\.back\(/,
    "HTTPRoute form must not depend on window.history.back after shell adoption"
  );
});

test("HTTPRoute form interpolates route kind labels through the route form shell", () => {
  const httpRouteFormSource = readSource("src/components/resources/httproute-form.tsx");

  assert.match(
    httpRouteFormSource,
    /kind="HTTPRoute"/,
    "HTTPRoute form must pass the HTTPRoute kind to RouteFormShell"
  );
  assert.match(
    httpRouteFormSource,
    /resourcePath="httproute"/,
    "HTTPRoute form must pass the resource path to RouteFormShell"
  );
});

test("non-HTTP route create pages delegate to reusable resource editors", () => {
  for (const [routePath, componentName] of [
    ["src/app/[locale]/(dashboard)/routes/create/grpcroute/page.tsx", "GRPCRouteForm"],
    ["src/app/[locale]/(dashboard)/routes/create/tcproute/page.tsx", "TCPRouteForm"],
    ["src/app/[locale]/(dashboard)/routes/create/tlsroute/page.tsx", "TLSRouteForm"],
    ["src/app/[locale]/(dashboard)/routes/create/udproute/page.tsx", "UDPRouteForm"],
  ]) {
    const source = readSource(routePath);
    assert.match(source, new RegExp(componentName), `${routePath} must render ${componentName}`);
    assert.doesNotMatch(source, /applyResource\(/, `${routePath} must not inline manifest submission`);
    assert.doesNotMatch(source, /useState\(/, `${routePath} must not own form state after extraction`);
  }
});

test("route edit page dispatches editors by route kind instead of hardcoding HTTPRoute", () => {
  const routeEditSource = readSource(
    "src/app/[locale]/(dashboard)/routes/[kind]/[namespace]/[name]/edit/page.tsx"
  );

  assert.match(routeEditSource, /GRPCRouteForm/, "route edit page must support GRPCRoute editing");
  assert.match(routeEditSource, /TCPRouteForm/, "route edit page must support TCPRoute editing");
  assert.match(routeEditSource, /TLSRouteForm/, "route edit page must support TLSRoute editing");
  assert.match(routeEditSource, /UDPRouteForm/, "route edit page must support UDPRoute editing");
  assert.doesNotMatch(
    routeEditSource,
    /const formData = httpRouteResourceToFormData\(data as Record<string, any>\);/,
    "route edit page must not always coerce every route into HTTPRoute form data"
  );
});

test("feature gate renders a controlled unavailable state", () => {
  const source = readSource("src/components/dashboard/capability-gate.tsx");
  assert.match(source, /FeatureUnavailable/, "capability gate must render the shared unavailable view");
  assert.match(source, /useDashboardCapabilitiesState/, "capability gate must read runtime capabilities");
  assert.doesNotMatch(source, /useDashboardCapabilities\(/, "capability gate must not issue a duplicate capability query");
  assert.match(source, /404/, "capability gate must only treat missing capability endpoint as unavailable");
  assert.match(
    source,
    /error\s*&&\s*!hasRemoteCapabilities/,
    "capability gate must only bypass unavailable handling when there is no usable cached capability state"
  );
});

test("code block keeps Monaco behind explicit operator activation", () => {
  const source = readSource("src/components/dashboard/code-block.tsx");
  const monacoSource = readSource("src/components/dashboard/monaco-editor.tsx");
  const gatewayPage = readSource("src/app/[locale]/(dashboard)/gateways/[namespace]/[name]/page.tsx");
  const routePage = readSource("src/app/[locale]/(dashboard)/routes/[kind]/[namespace]/[name]/page.tsx");

  assert.match(
    source,
    /editorEnabled/,
    "CodeBlock must use explicit activation state before mounting Monaco"
  );
  assert.ok(
    source.includes('import("./monaco-editor")'),
    "CodeBlock must keep Monaco behind a lazy client-only import"
  );
  assert.match(
    source,
    /editorEnabled\s*\?/,
    "CodeBlock must branch between preview mode and editor mode"
  );
  assert.match(
    source,
    /setEditorEnabled\(true\)/,
    "CodeBlock must expose an explicit activation path"
  );
  assert.match(
    monacoSource,
    /@monaco-editor\/react/,
    "monaco-editor.tsx must remain the Monaco import boundary"
  );
  assert.match(gatewayPage, /CodeBlock/, "gateway detail page must continue to consume CodeBlock");
  assert.match(routePage, /CodeBlock/, "route detail page must continue to consume CodeBlock");
  assert.doesNotMatch(gatewayPage, /MonacoEditor/, "gateway detail page must not import Monaco directly");
  assert.doesNotMatch(routePage, /MonacoEditor/, "route detail page must not import Monaco directly");
});

test("dashboard shared navigation wrappers localize in-app routes", () => {
  const linkSource = readSource("src/components/dashboard/localized-link.tsx");
  const routerSource = readSource("src/lib/use-localized-dashboard-router.ts");
  const sidebarSource = readSource("src/components/dashboard/sidebar-nav.tsx");
  const dialogSource = readSource("src/components/dashboard/select-route-type-dialog.tsx");
  const searchSource = readSource("src/components/dashboard/global-search.tsx");

  assert.match(
    linkSource,
    /localizeDashboardPath/,
    "LocalizedLink must localize dashboard hrefs before rendering next/link"
  );
  assert.match(
    routerSource,
    /router\.push\(localizedHref, options\)/,
    "useLocalizedDashboardRouter must use the computed localized push target"
  );
  assert.match(
    routerSource,
    /router\.replace\(localizedHref, options\)/,
    "useLocalizedDashboardRouter must use the computed localized replace target"
  );
  assert.match(
    routerSource,
    /router\.prefetch\(localizedHref, options\)/,
    "useLocalizedDashboardRouter must localize prefetch targets and forward options"
  );
  assert.match(
    sidebarSource,
    /LocalizedLink/,
    "sidebar nav must render localized dashboard links"
  );
  assert.doesNotMatch(
    sidebarSource,
    /<Link key=\{item\.href\} href=\{item\.href\}>/,
    "sidebar nav must not forward locale-neutral plugin hrefs directly into next/link"
  );
  assert.match(
    dialogSource,
    /LocalizedLink/,
    "route-type dialog must render localized create-route links"
  );
  assert.match(
    searchSource,
    /useLocalizedDashboardRouter/,
    "global search must use the localized dashboard router wrapper"
  );
  assert.doesNotMatch(
    searchSource,
    /router\.push\(href\)/,
    "global search must not push locale-neutral hrefs directly"
  );
});

test("resource forms use localized dashboard links for operator back navigation", () => {
  function escapeRegExp(value) {
    return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  for (const { routePath, href, navigationOwner } of [
    {
      routePath: "src/components/resources/aiservice-form.tsx",
      href: "/ai/services",
      navigationOwner: "form",
    },
    {
      routePath: "src/components/resources/backendtls-form.tsx",
      href: "/backend-tls",
      navigationOwner: "shell",
    },
    {
      routePath: "src/components/resources/referencegrant-form.tsx",
      href: "/reference-grants",
      navigationOwner: "shell",
    },
    {
      routePath: "src/components/resources/httproute-form.tsx",
      href: "/routes",
      navigationOwner: "shell",
    },
    {
      routePath: "src/components/resources/grpcroute-form.tsx",
      href: "/routes",
      navigationOwner: "shell",
    },
    {
      routePath: "src/components/resources/tcproute-form.tsx",
      href: "/routes",
      navigationOwner: "shell",
    },
    {
      routePath: "src/components/resources/tlsroute-form.tsx",
      href: "/routes",
      navigationOwner: "shell",
    },
    {
      routePath: "src/components/resources/udproute-form.tsx",
      href: "/routes",
      navigationOwner: "shell",
    },
    {
      routePath: "src/components/resources/tokenpolicy-form.tsx",
      href: "/ai/token-policies",
      navigationOwner: "form",
    },
  ]) {
    const source = readSource(routePath);
    const escapedHref = escapeRegExp(href);
    const localizedLinkPattern = new RegExp(`<LocalizedLink\\s+href="${escapedHref}"`, "g");

    if (navigationOwner === "shell") {
      const shellImport = /import\s+\{\s*RouteFormShell\s*\}\s+from\s+"\.\/route-form-skeleton";?/;
      const editorShellImport = /import\s+\{\s*ResourceEditorShell\s*\}\s+from\s+"\.\/resource-editor-shell";?/;
      const usesRouteShell = shellImport.test(source);

      if (usesRouteShell) {
        assert.match(
          source,
          /<RouteFormShell[\s\S]*>/,
          `${routePath} must render through RouteFormShell`
        );
      } else {
        assert.match(
          source,
          editorShellImport,
          `${routePath} must import ResourceEditorShell`
        );
        assert.match(
          source,
          new RegExp(`<ResourceEditorShell[\\s\\S]*backHref="${escapedHref}"`),
          `${routePath} must delegate back and cancel navigation to ResourceEditorShell for ${href}`
        );
      }
      assert.doesNotMatch(
        source,
        /LocalizedLink/,
        `${routePath} should not mention LocalizedLink directly after shared-shell adoption`
      );
    } else {
      assert.equal(
        source.match(localizedLinkPattern)?.length ?? 0,
        2,
        `${routePath} must render both back and cancel navigation with LocalizedLink to ${href}`
      );
    }
    assert.doesNotMatch(
      source,
      /import\s+Link\s+from\s+"next\/link";?/,
      `${routePath} must not import raw next/link`
    );

    for (const barePattern of [
      new RegExp(`<Link\\s+href="${escapedHref}"`),
      new RegExp(`<a\\s+href="${escapedHref}"`),
      new RegExp(`router\\.push\\("${escapedHref}"\\)`),
      new RegExp(`router\\.replace\\("${escapedHref}"\\)`),
      new RegExp(`window\\.location\\.href\\s*=\\s*"${escapedHref}"`),
      new RegExp(`window\\.location\\.assign\\("${escapedHref}"\\)`),
      new RegExp(`window\\.location\\.replace\\("${escapedHref}"\\)`),
    ]) {
      assert.doesNotMatch(
        source,
        barePattern,
        `${routePath} must not keep bare in-app navigation to ${href}`
      );
    }
  }
});

test("top bar isolates pathname-sensitive rendering from unrelated shell controls", () => {
  const topBarSource = readSource("src/components/dashboard/top-bar.tsx");
  const titleSource = readSource("src/components/dashboard/top-bar-page-title.tsx");
  const actionsSource = readSource("src/components/dashboard/top-bar-actions.tsx");
  const localeSource = readSource("src/components/dashboard/top-bar-locale-switcher.tsx");

  assert.match(
    topBarSource,
    /TopBarPageTitle/,
    "TopBar must delegate pathname-derived title rendering into a focused child component"
  );
  assert.match(
    topBarSource,
    /TopBarActions/,
    "TopBar must delegate non-pathname shell controls into a separate child component"
  );
  assert.match(
    topBarSource,
    /TopBarLocaleSwitcher/,
    "TopBar must delegate locale path switching into its own child component"
  );
  assert.match(
    topBarSource,
    /MobileSidebarNav/,
    "TopBar must host the mobile sidebar trigger inside the header"
  );
  assert.doesNotMatch(
    topBarSource,
    /usePathname/,
    "TopBar shell must stop subscribing the entire header to pathname changes"
  );
  assert.doesNotMatch(
    topBarSource,
    /useTheme/,
    "TopBar shell must stop owning theme state directly"
  );
  assert.doesNotMatch(
    topBarSource,
    /useAtom/,
    "TopBar shell must stop owning refresh atom state directly"
  );

  assert.match(
    titleSource,
    /usePathname/,
    "TopBarPageTitle must be the pathname-aware rendering boundary"
  );
  assert.match(
    titleSource,
    /truncate/,
    "TopBarPageTitle must truncate long route titles instead of pushing header controls"
  );
  assert.match(
    actionsSource,
    /GlobalSearch/,
    "TopBarActions must host the search box outside the pathname boundary"
  );
  assert.match(
    actionsSource,
    /hidden md:block/,
    "TopBarActions must hide the wide search input on compact headers"
  );
  assert.match(
    localeSource,
    /usePathname/,
    "TopBarLocaleSwitcher must own locale route replacement logic"
  );
});

test("Gateway form adopts the shared dual-mode editor shell", () => {
  const gatewayFormSource = readSource("src/components/resources/gateway-form.tsx");

  assert.match(
    gatewayFormSource,
    /import\s+\{\s*ResourceEditorShell\s*\}\s+from\s+"\.\/resource-editor-shell";?/,
    "Gateway form must import the shared dual-mode editor shell"
  );
  assert.match(
    gatewayFormSource,
    /<ResourceEditorShell[\s\S]*backHref="\/gateways"/,
    "Gateway form must render through the shared dual-mode editor shell"
  );
  assert.doesNotMatch(
    gatewayFormSource,
    /LocalizedLink/,
    "Gateway form should delegate LocalizedLink wiring to the shared shell instead of mentioning it locally"
  );
  assert.doesNotMatch(
    gatewayFormSource,
    /window\.history\.back\(/,
    "Gateway form must not depend on window.history.back after shell adoption"
  );
});
