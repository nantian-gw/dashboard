"use client";

import type { ComponentProps } from "react";
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import Link, { type LinkProps } from "next/link";
import { useLocale } from "next-intl";
import { useRouter } from "next/navigation";
import { localizeDashboardPath } from "@/lib/dashboard-navigation";

const HOVER_PREWARM_DELAY_MS = 150;
const QUERY_PREWARM_IDLE_TIMEOUT_MS = 1000;

type IdleDeadlineLike = {
  didTimeout: boolean;
  timeRemaining: () => number;
};

type WindowWithIdleCallback = Window & {
  requestIdleCallback?: (
    callback: (deadline: IdleDeadlineLike) => void,
    options?: { timeout?: number }
  ) => number;
  cancelIdleCallback?: (handle: number) => void;
};

type LocalizedLinkProps = Omit<ComponentProps<typeof Link>, "href"> &
  Pick<LinkProps, "replace" | "scroll" | "prefetch"> & {
    href: string;
    queryPrewarm?: boolean;
  };

function scheduleQueryPrewarm(queryClient: QueryClient, localizedHref: string) {
  const run = () => {
    void import("@/lib/dashboard-query-prewarm")
      .then(({ prewarmDashboardQueries }) => {
        prewarmDashboardQueries(queryClient, localizedHref);
      })
      .catch(() => {
        // Best-effort optimization only.
      });
  };

  if (typeof window === "undefined") {
    return;
  }

  const idleWindow = window as WindowWithIdleCallback;
  if (typeof idleWindow.requestIdleCallback === "function") {
    idleWindow.requestIdleCallback(run, { timeout: QUERY_PREWARM_IDLE_TIMEOUT_MS });
    return;
  }

  setTimeout(run, 0);
}

export function LocalizedLink({
  href,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  prefetch,
  queryPrewarm = true,
  ...props
}: LocalizedLinkProps) {
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const localizedHref = localizeDashboardPath(locale, href);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prewarmedHrefRef = useRef<string | null>(null);

  function clearHoverTimer() {
    if (hoverTimerRef.current !== null) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }

  function handlePrewarm() {
    clearHoverTimer();

    // Skip duplicate same href prewarm work for this mounted link instance.
    if (prewarmedHrefRef.current === localizedHref) {
      return;
    }

    if (prefetch !== false) {
      try {
        void router.prefetch(localizedHref);
      } catch {
        // Best-effort optimization only.
      }
    }

    if (queryPrewarm !== false) {
      try {
        scheduleQueryPrewarm(queryClient, localizedHref);
      } catch {
        // Best-effort optimization only.
      }
    }

    if (prefetch !== false || queryPrewarm !== false) {
      prewarmedHrefRef.current = localizedHref;
    }
  }

  useEffect(() => {
    prewarmedHrefRef.current = null;
    clearHoverTimer();
    return clearHoverTimer;
  }, [localizedHref]);

  return (
    <Link
      href={localizedHref}
      prefetch={prefetch}
      onMouseEnter={(event) => {
        clearHoverTimer();
        if (prewarmedHrefRef.current !== localizedHref) {
          hoverTimerRef.current = setTimeout(() => {
            handlePrewarm();
          }, HOVER_PREWARM_DELAY_MS);
        }
        onMouseEnter?.(event);
      }}
      onMouseLeave={(event) => {
        clearHoverTimer();
        onMouseLeave?.(event);
      }}
      onFocus={(event) => {
        handlePrewarm();
        onFocus?.(event);
      }}
      {...props}
    />
  );
}
