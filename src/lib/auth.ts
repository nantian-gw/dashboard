import NextAuth, { CredentialsSignin } from "next-auth";
import { getToken } from "next-auth/jwt";
import Credentials from "next-auth/providers/credentials";
import { isIP } from "node:net";
import { CONTROLPLANE_ADMIN_URL } from "@/lib/admin-urls";
import { createFixedWindowRateLimiter, type RateLimitResult } from "./rate-limit";

const AUTH_RATE_LIMIT_MAX_ATTEMPTS = 10;
const AUTH_RATE_LIMIT_WINDOW_MS = 60_000;
const AUTH_ERROR_CODE_INVALID = "invalid";
const AUTH_ERROR_CODE_RATE_LIMITED = "rate_limited";
const AUTH_ERROR_CODE_NETWORK = "network";
const SUPPRESSED_AUTH_ERROR_CODES = new Set([
  "credentials",
  AUTH_ERROR_CODE_INVALID,
  AUTH_ERROR_CODE_RATE_LIMITED,
]);

type TokenVerificationResult = "valid" | "invalid" | "network_error";
type TokenVerificationOutcome =
  | { result: "valid" }
  | { result: "invalid" }
  | { result: "network_error"; error?: Error; responseStatus?: number };

const authRateLimiter = createFixedWindowRateLimiter({
  limit: AUTH_RATE_LIMIT_MAX_ATTEMPTS,
  windowMs: AUTH_RATE_LIMIT_WINDOW_MS,
});

class InvalidCredentialsError extends CredentialsSignin {
  code = AUTH_ERROR_CODE_INVALID;
}

class RateLimitedCredentialsError extends CredentialsSignin {
  code = AUTH_ERROR_CODE_RATE_LIMITED;
}

class NetworkCredentialsError extends CredentialsSignin {
  code = AUTH_ERROR_CODE_NETWORK;

  constructor(cause?: Error, responseStatus?: number) {
    super("Controlplane token verification failed");

    const details: Record<string, unknown> = {};
    if (cause) {
      details.err = cause;
    }
    if (typeof responseStatus === "number") {
      details.responseStatus = responseStatus;
    }
    if (Object.keys(details).length > 0) {
      Object.defineProperty(this, "cause", {
        configurable: true,
        enumerable: false,
        value: details,
        writable: true,
      });
    }
  }
}

const DEFAULT_AUTH_TRUSTED_PROXY_HOPS = 1;

function resolveAuthSecret(): string | undefined {
  return process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
}

const authSecret = resolveAuthSecret();

function parseTrustedProxyHops(raw: string | undefined): number | null {
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_AUTH_TRUSTED_PROXY_HOPS;
  if (!/^\d+$/.test(trimmed)) return null;
  return Number.parseInt(trimmed, 10);
}

function forwardedForValues(value: string | null): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function isSecureAuthRequest(request: Request): boolean {
  if (request.headers.get("x-forwarded-proto") === "https") return true;
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

type RateLimitFallbackReason =
  | "config-invalid"
  | "no-trusted-proxy"
  | "header-missing"
  | "header-invalid";

type RateLimitKeyResolution = {
  key: string;
  fallbackReason?: RateLimitFallbackReason;
};

function resolveAuthRateLimitKey(request?: Request): RateLimitKeyResolution {
  // Clients can prepend arbitrary entries to X-Forwarded-For; each trusted
  // proxy appends the peer address it observed on the right, so the client IP
  // is the entry `hops` positions from the right.
  const hops = parseTrustedProxyHops(process.env.AUTH_TRUSTED_PROXY_HOPS);
  if (hops === null) {
    return { key: "ip:unknown", fallbackReason: "config-invalid" };
  }
  if (hops === 0) {
    return { key: "ip:unknown", fallbackReason: "no-trusted-proxy" };
  }

  const forwardedFor = forwardedForValues(
    request?.headers.get("x-forwarded-for") ?? null
  );
  if (forwardedFor.length < hops) {
    return { key: "ip:unknown", fallbackReason: "header-missing" };
  }

  const clientIp = forwardedFor[forwardedFor.length - hops];
  if (!clientIp) {
    return { key: "ip:unknown", fallbackReason: "header-missing" };
  }
  if (isIP(clientIp) === 0) {
    return { key: "ip:unknown", fallbackReason: "header-invalid" };
  }
  return { key: `ip:${clientIp}` };
}

export function getAuthRateLimitKey(request?: Request): string {
  return resolveAuthRateLimitKey(request).key;
}

const warnedRateLimitFallbacks = new Set<string>();

function warnRateLimitFallbackOnce(kind: string, message: string): void {
  if (warnedRateLimitFallbacks.has(kind)) return;
  warnedRateLimitFallbacks.add(kind);
  console.warn(`[auth][rate-limit] ${message}`);
}

export function checkAuthRateLimit(request?: Request): RateLimitResult {
  const resolution = resolveAuthRateLimitKey(request);
  switch (resolution.fallbackReason) {
    case "config-invalid":
      warnRateLimitFallbackOnce(
        "config-invalid",
        "AUTH_TRUSTED_PROXY_HOPS is invalid; login clients share the ip:unknown rate-limit bucket until it is fixed"
      );
      break;
    case "no-trusted-proxy":
      warnRateLimitFallbackOnce(
        "no-trusted-proxy",
        "AUTH_TRUSTED_PROXY_HOPS is 0; X-Forwarded-For is ignored and login clients share the ip:unknown rate-limit bucket"
      );
      break;
    case "header-missing":
      warnRateLimitFallbackOnce(
        "header-missing",
        "X-Forwarded-For is missing or shorter than AUTH_TRUSTED_PROXY_HOPS; affected login clients share the ip:unknown rate-limit bucket"
      );
      break;
    case "header-invalid":
      warnRateLimitFallbackOnce(
        "header-invalid",
        "the selected X-Forwarded-For hop is not a valid IP address; affected login clients share the ip:unknown rate-limit bucket"
      );
      break;
  }
  return authRateLimiter.check(resolution.key);
}

export function resetAuthRateLimitForTests(): void {
  authRateLimiter.reset();
  warnedRateLimitFallbacks.clear();
}

function isSuppressedCredentialsError(error: Error): error is CredentialsSignin {
  return (
    error instanceof CredentialsSignin &&
    SUPPRESSED_AUTH_ERROR_CODES.has(error.code)
  );
}

function createNetworkCredentialsError(
  outcome: Extract<TokenVerificationOutcome, { result: "network_error" }>
): NetworkCredentialsError {
  if (typeof outcome.responseStatus === "number") {
    return new NetworkCredentialsError(
      new Error(
        `Controlplane token verification returned HTTP ${outcome.responseStatus}`
      ),
      outcome.responseStatus
    );
  }

  return new NetworkCredentialsError(outcome.error);
}

export function logAuthError(error: Error): void {
  if (isSuppressedCredentialsError(error)) return;

  const name = error instanceof CredentialsSignin ? error.type : error.name;
  console.error(`[auth][error] ${name}: ${error.message}`);

  const cause = (error as Error & { cause?: unknown }).cause;
  if (
    cause &&
    typeof cause === "object" &&
    "err" in cause &&
    cause.err instanceof Error
  ) {
    const { err, ...data } = cause as { err: Error } & Record<string, unknown>;
    console.error("[auth][cause]:", err.stack);
    if (Object.keys(data).length > 0) {
      console.error("[auth][details]:", JSON.stringify(data, null, 2));
    }
    return;
  }

  if (error.stack) {
    // Log the stack without its first line; the name/message is logged above.
    const stackBody = error.stack.split("\n").slice(1).join("\n");
    if (stackBody) console.error(stackBody);
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    Credentials({
      credentials: {
        token: { label: "Token", type: "text" },
      },
      authorize: async (credentials, request) => {
        const token = (credentials?.token as string)?.trim();
        if (!token) return null;

        const rateLimit = checkAuthRateLimit(request);
        if (!rateLimit.allowed) throw new RateLimitedCredentialsError();

        const verification = await verifyTokenAgainstControlplaneDetailed(token);
        if (verification.result === "invalid") {
          throw new InvalidCredentialsError();
        }
        if (verification.result === "network_error") {
          throw createNetworkCredentialsError(verification);
        }

        return {
          id: "admin",
          name: "Admin",
          email: "admin@nantian-gw",
          token,
        };
      },
    }),
  ],
  secret: authSecret,
  pages: {
    signIn: "/login",
  },
  logger: {
    error: logAuthError,
  },
  callbacks: {
    jwt: async ({ token, user }) => {
      if (user?.token) {
        token.accessToken = user.token;
        token.expiresAt = Date.now() + 3600 * 1000; // 1 hour from login
      }
      if (
        token.expiresAt &&
        Date.now() > (token.expiresAt as number) - 300_000
      ) {
        token = await revalidateAccessToken(token);
      }
      return token;
    },
    session: async ({ session, token }) => {
      void token;
      return session;
    },
  },
  session: {
    maxAge: 8 * 60 * 60, // 8 hours
    updateAge: 30 * 60, // 30 minutes
  },
});

export async function getServerAccessToken(request: Request): Promise<string | null> {
  const token = await getToken({
    req: request,
    secret: authSecret,
    secureCookie: isSecureAuthRequest(request),
  });
  const accessToken = typeof token?.accessToken === "string" ? token.accessToken.trim() : "";
  return accessToken || null;
}

async function verifyTokenAgainstControlplaneDetailed(
  token: string
): Promise<TokenVerificationOutcome> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(
      `${CONTROLPLANE_ADMIN_URL}/v1/auth/verify`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      }
    );

    if (response.ok) {
      const body = await response.json().catch(() => null);
      if (body?.authenticated === true) return { result: "valid" as const };
      return { result: "invalid" as const };
    }
    if (response.status === 401 || response.status === 403) {
      return { result: "invalid" };
    }

    return {
      result: "network_error",
      responseStatus: response.status,
    };
  } catch (error) {
    return {
      result: "network_error",
      error:
        error instanceof Error
          ? error
          : new Error("Controlplane token verification failed"),
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function revalidateAccessToken(token: import("@auth/core/jwt").JWT): Promise<import("@auth/core/jwt").JWT> {
  if (!token.accessToken) return token;

  const verification = await verifyTokenAgainstControlplaneDetailed(
    token.accessToken as string
  );

  if (verification.result === "valid") {
    token.expiresAt = Date.now() + 3600 * 1000;
  }
  // If invalid or network error, keep existing token (session will expire naturally)

  return token;
}

export async function verifyTokenAgainstControlplane(
  token: string
): Promise<TokenVerificationResult> {
  const verification = await verifyTokenAgainstControlplaneDetailed(token);
  return verification.result;
}
