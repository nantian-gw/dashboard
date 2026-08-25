"use client";

import { createContext, useContext, useMemo } from "react";
import { usePathname } from "next/navigation";
import { useDashboardCapabilities } from "@/hooks/use-api/use-summary";
import {
  DEFAULT_DASHBOARD_CAPABILITIES,
  DASHBOARD_ROUTE_SEGMENTS,
  type DashboardCapabilities,
} from "@/lib/dashboard-capabilities";

type DashboardCapabilitiesContextValue = {
  capabilities: DashboardCapabilities;
  error: unknown;
  hasRemoteCapabilities: boolean;
  isLoading: boolean;
};

const DashboardCapabilitiesContext =
  createContext<DashboardCapabilitiesContextValue | null>(null);


function isDashboardPathname(pathname: string) {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length === 1) {
    return true;
  }
  return DASHBOARD_ROUTE_SEGMENTS.includes(segments[1] ?? "");
}

function mergeDashboardCapabilities(
  remote: Partial<DashboardCapabilities> | undefined,
): DashboardCapabilities {
  return {
    ...DEFAULT_DASHBOARD_CAPABILITIES,
    ...(remote ?? {}),
  };
}

export function DashboardCapabilitiesProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isDashboardRoute = isDashboardPathname(pathname);
  const query = useDashboardCapabilities(isDashboardRoute);
  const value = useMemo(
    () => ({
      capabilities: isDashboardRoute
        ? mergeDashboardCapabilities(query.data)
        : DEFAULT_DASHBOARD_CAPABILITIES,
      error: isDashboardRoute ? query.error : null,
      hasRemoteCapabilities: Boolean(isDashboardRoute && query.data),
      isLoading: isDashboardRoute && query.isLoading,
    }),
    [isDashboardRoute, query.data, query.error, query.isLoading],
  );

  return (
    <DashboardCapabilitiesContext.Provider value={value}>
      {children}
    </DashboardCapabilitiesContext.Provider>
  );
}

export function useDashboardCapabilitiesState() {
  const value = useContext(DashboardCapabilitiesContext);
  if (!value) {
    throw new Error(
      "useDashboardCapabilitiesState must be used within DashboardCapabilitiesProvider",
    );
  }
  return value;
}
