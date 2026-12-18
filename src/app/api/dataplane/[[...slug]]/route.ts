import { NextRequest, NextResponse } from "next/server";
import { trace, Span } from "@opentelemetry/api";
import { getServerAccessToken } from "@/lib/auth";
import {
  mapNodePayload,
} from "@/lib/admin-models";
import {
  CONTROLPLANE_ADMIN_URL,
  DATAPLANE_ADMIN_URL,
  DATAPLANE_BEARER_TOKEN,
  ADMIN_API_TIMEOUT_MS,
} from "@/lib/admin-urls";
import {
  buildProxyHeaders,
  proxyResponseHeaders,
  withProxyCacheControl,
  PROXY_CACHE_CONTROL,
} from "@/lib/proxy-headers";
import {
  validateCsrfToken,
  getCsrfTokenFromCookies,
  CSRF_HEADER_NAME,
} from "@/lib/csrf";
import {
  getCached,
  setCache,
  buildCacheKey,
  buildAuthCacheScope,
} from "@/lib/bff-cache";
import { resolveProxyTargetUrl } from "@/lib/proxy-target";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const DEFAULT_TARGET = DATAPLANE_ADMIN_URL;
const CONTROLPLANE_TARGET = CONTROLPLANE_ADMIN_URL;
const TIMEOUT_MS = ADMIN_API_TIMEOUT_MS;

type LegacyTarget = {
  target: string;
  path: string;
};

function legacyDataplaneTarget(slug: string): LegacyTarget | null {
  if (slug === "/v1/nodes") {
    return { target: CONTROLPLANE_TARGET, path: "/v1/nodes" };
  }
  return null;
}

function legacyDataplanePayload(slug: string, data: unknown): unknown {
  if (slug === "/v1/nodes") return mapNodePayload(data);
  return data;
}

function degradedDataplaneSummaryPayload(): Record<string, unknown> {
  return {
    availability: {
      state: "degraded",
      reason: "unauthorized",
    },
  };
}

export async function handler(request: NextRequest): Promise<NextResponse> {
  const token = await getServerAccessToken(request);
  if (!token) {
    return NextResponse.json(
      { error: "unauthorized", message: "Authentication required" },
      { status: 401 }
    );
  }

  // CSRF validation for state-changing methods
  if (!SAFE_METHODS.has(request.method)) {
    const cookieToken = getCsrfTokenFromCookies(request.headers.get("cookie"));
    const headerToken = request.headers.get(CSRF_HEADER_NAME);
    if (!validateCsrfToken(cookieToken, headerToken)) {
      return NextResponse.json(
        { error: "csrf_invalid", message: "Invalid or missing CSRF token" },
        { status: 403 }
      );
    }
  }

  const pathname = request.nextUrl.pathname;
  const slug = pathname.replace("/api/dataplane", "") || "/";
  const legacyTarget = request.method === "GET" ? legacyDataplaneTarget(slug) : null;
  const upstreamTarget = legacyTarget ? legacyTarget.target : DEFAULT_TARGET;
  const targetUrl = resolveProxyTargetUrl(
    legacyTarget ? legacyTarget.path : slug,
    upstreamTarget
  );
  if (!targetUrl) {
    return NextResponse.json(
      { error: "invalid_proxy_path", message: "Proxy path must stay on the configured upstream" },
      { status: 400 }
    );
  }
  targetUrl.search = request.nextUrl.search;

  // The dataplane admin may use a different bearer token than the controlplane
  // admin. When DATAPLANE_BEARER_TOKEN is configured, use it for requests
  // forwarded to the dataplane; for controlplane targets (legacy /v1/nodes)
  // keep using the session token.
  const isDataplaneTarget = !legacyTarget;
  const dataplaneToken = DATAPLANE_BEARER_TOKEN || token;
  const effectiveToken = isDataplaneTarget ? dataplaneToken : token;
  const headers = buildProxyHeaders(
    request.headers,
    effectiveToken ? { Authorization: `Bearer ${effectiveToken}` } : {}
  );
  const cacheScope = buildAuthCacheScope(token, effectiveToken);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

  let getSpan: Span | undefined;

  try {
    if (request.method === "GET") {
      getSpan = trace.getTracer("nantian-gw-dashboard").startSpan("proxy.dataplane.GET");
      getSpan.setAttribute("http.url", request.nextUrl.pathname);

      const cacheKey = buildCacheKey(request.nextUrl.pathname, request.nextUrl.search, cacheScope);
      const cached = getCached(cacheKey);
      if (cached) {
        clearTimeout(timeout);
        getSpan.setAttribute("http.cache", "hit");
        getSpan.end();
        const respHeaders = new Headers(cached.headers);
        respHeaders.set("Cache-Control", PROXY_CACHE_CONTROL);
        return new NextResponse(cached.body, {
          status: cached.status,
          headers: respHeaders,
        });
      }
    }

    const body =
      request.method === "GET" || request.method === "HEAD"
        ? undefined
        : await request.text();

    const response = await fetch(targetUrl.href, {
      method: request.method,
      headers,
      body,
      redirect: "manual",
      signal: controller.signal,
    });

    if (getSpan) {
      getSpan.setAttribute("http.status_code", response.status);
    }

    if (
      slug === "/v1/summary" &&
      (response.status === 401 || response.status === 403)
    ) {
      clearTimeout(timeout);
      getSpan?.end();
      return NextResponse.json(degradedDataplaneSummaryPayload(), {
        headers: { "Cache-Control": PROXY_CACHE_CONTROL },
      });
    }

    clearTimeout(timeout);

    if (request.method === "GET" && response.ok) {
      const bodyText = await response.text();
      const cacheKey = buildCacheKey(request.nextUrl.pathname, request.nextUrl.search, cacheScope);
      const contentType = response.headers.get("content-type") || "";
      if (legacyTarget && contentType.includes("application/json")) {
        const payload = legacyDataplanePayload(slug, JSON.parse(bodyText));
        const responseBody = JSON.stringify(payload);
        setCache(cacheKey, {
          body: responseBody,
          status: response.status,
          headers: Object.fromEntries(proxyResponseHeaders(response).entries()),
        });
        getSpan?.end();
        return new NextResponse(responseBody, {
          status: response.status,
          headers: withProxyCacheControl(proxyResponseHeaders(response)),
        });
      }
      setCache(cacheKey, {
        body: bodyText,
        status: response.status,
        headers: Object.fromEntries(proxyResponseHeaders(response).entries()),
      });
      getSpan?.end();
      return new NextResponse(bodyText, {
        status: response.status,
        headers: withProxyCacheControl(proxyResponseHeaders(response)),
      });
    }

    const contentType = response.headers.get("content-type") || "";
    if (legacyTarget && contentType.includes("application/json")) {
      const data = await response.json();
      const payload = legacyDataplanePayload(slug, data);
      getSpan?.end();
      return new NextResponse(JSON.stringify(payload), {
        status: response.status,
        headers: withProxyCacheControl(proxyResponseHeaders(response)),
      });
    }
    getSpan?.end();
    return new NextResponse(response.body, {
      status: response.status,
      headers: withProxyCacheControl(proxyResponseHeaders(response)),
    });
  } catch {
    clearTimeout(timeout);
    getSpan?.end();
    return NextResponse.json(
      {
        error: "admin_proxy_unavailable",
        message: "dataplane admin unavailable",
      },
      { status: 502 }
    );
  }
}

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const DELETE = handler;
export const PATCH = handler;
export const HEAD = handler;
