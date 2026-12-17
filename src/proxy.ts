import { auth } from "@/lib/auth";
import createIntlMiddleware from "next-intl/middleware";
import { routing } from "./i18n/routing";
import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { generateCsrfToken, getCsrfCookieHeader } from "@/lib/csrf";

const intlMiddleware = createIntlMiddleware(routing);

const I18N_EXCLUDED = ["/api", "/healthz", "/_next", "/_vercel"];
const AUTH_SESSION_COOKIE_NAMES = [
  "authjs.session-token",
  "__Secure-authjs.session-token",
  "next-auth.session-token",
  "__Secure-next-auth.session-token",
];
const HSTS_HEADER_VALUE = "max-age=31536000; includeSubDomains";

function generateNonce(): string {
  return randomBytes(16).toString("base64url");
}

function isI18nExcluded(pathname: string): boolean {
  return I18N_EXCLUDED.some((path) => pathname.startsWith(path)) || /\.[^/]+$/.test(pathname);
}

function cspWithNonce(nonce: string): string {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    `script-src 'self' 'nonce-${nonce}'`,
    "worker-src 'self' blob:",
    "connect-src 'self'",
  ].join("; ");
}

function hasAuthSessionCookie(request: NextRequest): boolean {
  const cookieHeader = request.headers.get("cookie") ?? "";
  return AUTH_SESSION_COOKIE_NAMES.some((cookieName) => {
    if (request.cookies.has(cookieName)) return true;
    return cookieHeader
      .split(";")
      .map((value) => value.trim())
      .some((value) => value.startsWith(`${cookieName}=`));
  });
}

function isRedirectResponse(response: NextResponse): boolean {
  return response.headers.has("location") || response.headers.has("x-middleware-redirect");
}

function forwardNonceToRenderRequest(
  response: NextResponse,
  request: NextRequest,
  nonce: string,
  csp: string
): void {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const overrideResponse = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  for (const [key, value] of overrideResponse.headers) {
    if (key === "x-middleware-next") continue;
    if (key === "x-middleware-override-headers" || key.startsWith("x-middleware-request-")) {
      response.headers.set(key, value);
    }
  }
}

function withRuntimeSecurityHeaders(response: NextResponse, request: NextRequest, nonce?: string): NextResponse {
  if (nonce) {
    const csp = cspWithNonce(nonce);
    response.headers.set("Content-Security-Policy", csp);

    if (!isRedirectResponse(response)) {
      forwardNonceToRenderRequest(response, request, nonce, csp);
    }

    // Set CSRF token cookie on page responses only. API routes are protected by
    // the current page cookie and should not rotate Set-Cookie on polling reads.
    const isSecure =
      request.nextUrl.protocol === "https:" ||
      request.headers.get("x-forwarded-proto") === "https";
    const csrfToken = generateCsrfToken();
    response.headers.append("Set-Cookie", getCsrfCookieHeader(csrfToken, { secure: isSecure }));
  }

  if (process.env.DASHBOARD_ENABLE_HSTS === "true") {
    response.headers.set("Strict-Transport-Security", HSTS_HEADER_VALUE);
  }

  return response;
}

export default async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  if (isI18nExcluded(pathname)) {
    return withRuntimeSecurityHeaders(NextResponse.next(), request);
  }

  const nonce = generateNonce();

  if (pathname === "/") {
    return withRuntimeSecurityHeaders(
      NextResponse.redirect(new URL(`/${routing.defaultLocale}/login`, request.url)),
      request, nonce
    );
  }

  const loginMatch = pathname.match(/^\/([a-z]{2})\/login/);
  if (loginMatch) {
    const locale = loginMatch[1];
    const session = hasAuthSessionCookie(request) ? await auth() : null;
    if (session?.user) {
      return withRuntimeSecurityHeaders(
        NextResponse.redirect(new URL(`/${locale}/overview`, request.url)),
        request, nonce
      );
    }
    return withRuntimeSecurityHeaders(intlMiddleware(request), request, nonce);
  }

  if (!hasAuthSessionCookie(request)) {
    const match = pathname.match(/^\/([a-z]{2})/);
    const locale = match && routing.locales.includes(match[1] as "en" | "zh")
      ? match[1]
      : routing.defaultLocale;
    const loginUrl = new URL(`/${locale}/login`, request.url);
    loginUrl.searchParams.set("callbackUrl", pathname);
    return withRuntimeSecurityHeaders(NextResponse.redirect(loginUrl), request, nonce);
  }

  return withRuntimeSecurityHeaders(intlMiddleware(request), request, nonce);
}

export const config = {
  matcher: ["/((?!_next|_vercel|.*\\..*).*)"],
};
