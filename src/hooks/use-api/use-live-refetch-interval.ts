"use client";

import { useAtomValue } from "jotai";
import { refreshEnabledAtom } from "@/lib/store";

type QueryWithErrorState = {
  state: {
    error: unknown;
  };
};

type LiveRefetchIntervalOptions = {
  baseMs?: number;
  errorMs?: number;
  jitterMs?: number;
};

const DEFAULT_BASE_MS = 30_000;
const DEFAULT_ERROR_MS = 60_000;
const DEFAULT_JITTER_MS = 5_000;

export function makeLiveRefetchInterval(
  refreshEnabled: boolean,
  {
    baseMs = DEFAULT_BASE_MS,
    errorMs = DEFAULT_ERROR_MS,
    jitterMs = DEFAULT_JITTER_MS,
  }: LiveRefetchIntervalOptions = {},
) {
  return (query: QueryWithErrorState) => {
    if (!refreshEnabled) return false;
    if (typeof document !== "undefined" && document.hidden) return false;
    if (query.state.error) return errorMs;
    return baseMs + Math.random() * jitterMs;
  };
}

export function useLiveRefetchInterval(
  options?: LiveRefetchIntervalOptions,
) {
  const refreshEnabled = useAtomValue(refreshEnabledAtom);
  return makeLiveRefetchInterval(refreshEnabled, options);
}

