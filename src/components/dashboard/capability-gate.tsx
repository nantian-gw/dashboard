"use client";

import { FeatureUnavailable } from "@/components/dashboard/feature-unavailable";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { useDashboardCapabilitiesState } from "@/components/dashboard/dashboard-capabilities-provider";
import type { DashboardCapabilityKey } from "@/lib/dashboard-capabilities";

export function CapabilityGate({
  capability,
  children,
}: {
  capability: DashboardCapabilityKey;
  children: React.ReactNode;
}) {
  const { capabilities, error, hasRemoteCapabilities, isLoading } =
    useDashboardCapabilitiesState();
  const isMissingCapabilityEndpoint =
    error instanceof Error &&
    error.message.includes("/v1/dashboard/capabilities") &&
    error.message.endsWith(": 404");

  if (isLoading) {
    return <PageSkeleton />;
  }
  if (isMissingCapabilityEndpoint && !hasRemoteCapabilities) {
    return <FeatureUnavailable />;
  }
  if (error && !hasRemoteCapabilities) {
    return <>{children}</>;
  }
  if (!capabilities[capability]) {
    return <FeatureUnavailable />;
  }
  return <>{children}</>;
}
