import NextAuth, { CredentialsSignin } from "next-auth";
import { getToken } from "next-auth/jwt";
import Credentials from "next-auth/providers/credentials";
import { CONTROLPLANE_ADMIN_URL } from "@/lib/admin-urls";
import { createFixedWindowRateLimiter, type RateLimitResult } from "./rate-limit";

const AUTH_RATE_LIMIT_MAX_ATTEMPTS = 10;
const AUTH_RATE_LIMIT_WINDOW_MS = 60_000;
const AUTH_ERROR_CODE_INVALID = "invalid";
const AUTH_ERROR_CODE_RATE_LIMITED = "rate_limited";
const AUTH_ERROR_CODE_NETWORK = "network";
const TOKEN_REVALIDATION_INTERVAL_MS = 3600 * 1000;
const TOKEN_REVALIDATE_BEFORE_EXPIRY_MS = 300_000;
const NETWORK_ERROR_GRACE_PERIOD_MS = 300_000;
const NETWORK_ERROR_RETRY_INTERVAL_MS = 60_000;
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
type AuthJwt = import("@auth/core/jwt").JWT & {
  accessToken?: string;
  expiresAt?: number;
  revoked?: boolean;
  networkErrorSince?: number;
};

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

function firstForwardedForValue(value: string | null): string {
  return value
    ?.split(",")
    .map((part) => part.trim())
    .find(Boolean) ?? "";
}

function headerValue(value: string | null): string {
  return value?.trim() ?? "";
}

function isSecureAuthRequest(request: Request): boolean {
  if (request.headers.get("x-forwarded-proto") === "https") return true;
  try {
    return new URL(request.url).protocol === "https:";
  } catch {
    return false;
  }
}

export function getAuthRateLimitKey(request?: Request): string {
  const forwardedFor = firstForwardedForValue(
    request?.headers.get("x-forwarded-for") ?? null
  );
  if (forwardedFor) return `ip:${forwardedFor}`;

  const realIp = headerValue(request?.headers.get("x-real-ip") ?? null);
  if (realIp) return `ip:${realIp}`;

  const cloudflareIp = headerValue(request?.headers.get("cf-connecting-ip") ?? null);
  if (cloudflareIp) return `ip:${cloudflareIp}`;

  return "ip:unknown";
}

export function checkAuthRateLimit(request?: Request): RateLimitResult {
  return authRateLimiter.check(getAuthRateLimitKey(request));
}

export function resetAuthRateLimitForTests(): void {
  authRateLimiter.reset();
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
  secret: process.env.AUTH_SECRET,
  pages: {
    signIn: "/login",
  },
  logger: {
    error: logAuthError,
  },
  callbacks: {
    jwt: async ({ token, user }) => {
      const authToken = token as AuthJwt;
      if (user?.token) {
        authToken.accessToken = user.token;
        authToken.expiresAt = Date.now() + TOKEN_REVALIDATION_INTERVAL_MS;
        delete authToken.revoked;
        delete authToken.networkErrorSince;
      }
      if (authToken.revoked || !authToken.accessToken) return null;
      if (
        typeof authToken.expiresAt === "number" &&
        Date.now() > authToken.expiresAt - TOKEN_REVALIDATE_BEFORE_EXPIRY_MS
      ) {
        return revalidateAccessToken(authToken);
      }
      return authToken;
    },
    session: async ({ session, token }) => {
      const authToken = token as AuthJwt | undefined;
      if (!authToken || authToken.revoked || !authToken.accessToken) {
        return { expires: session.expires };
      }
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
    secret: process.env.AUTH_SECRET,
    secureCookie: isSecureAuthRequest(request),
  });
  if (!token) return null;
  const authToken = token as AuthJwt;
  if (authToken.revoked) return null;
  if (typeof token.exp === "number" && Date.now() >= token.exp * 1000) return null;
  const accessToken = typeof authToken.accessToken === "string" ? authToken.accessToken.trim() : "";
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

function revokeToken(token: AuthJwt): null {
  delete token.accessToken;
  delete token.expiresAt;
  delete token.networkErrorSince;
  token.revoked = true;
  return null;
}

async function revalidateAccessToken(token: AuthJwt): Promise<AuthJwt | null> {
  if (!token.accessToken) return revokeToken(token);

  const verification = await verifyTokenAgainstControlplaneDetailed(token.accessToken);
  const now = Date.now();

  if (verification.result === "valid") {
    token.expiresAt = now + TOKEN_REVALIDATION_INTERVAL_MS;
    delete token.networkErrorSince;
    return token;
  }

  if (verification.result === "invalid") {
    return revokeToken(token);
  }

  const graceStartedAt =
    typeof token.networkErrorSince === "number" ? token.networkErrorSince : now;
  if (now - graceStartedAt >= NETWORK_ERROR_GRACE_PERIOD_MS) {
    return revokeToken(token);
  }
  token.networkErrorSince = graceStartedAt;
  // Delay the next revalidation attempt instead of retrying on every request.
  token.expiresAt =
    now + TOKEN_REVALIDATE_BEFORE_EXPIRY_MS + NETWORK_ERROR_RETRY_INTERVAL_MS;
  return token;
}

export async function verifyTokenAgainstControlplane(
  token: string
): Promise<TokenVerificationResult> {
  const verification = await verifyTokenAgainstControlplaneDetailed(token);
  return verification.result;
}
