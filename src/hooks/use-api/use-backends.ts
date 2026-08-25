"use client";

import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { controlplane } from "@/lib/api";
import { useLiveRefetchInterval } from "./use-live-refetch-interval";

const STALE_TIME = 30_000;
const GC_TIME = 5 * 60 * 1000;

export type BackendEndpoint = {
  address: string;
  port: number;
  healthy: boolean;
  zone?: string;
};

export type BackendCluster = {
  name: string;
  namespace: string;
  protocol: string;
  endpoints?: BackendEndpoint[];
  backendTlsValidation?: unknown;
  sessionPersistence?: unknown;
  loadBalancing?: unknown;
  circuitBreaker?: unknown;
  healthCheck?: unknown;
  outlierDetection?: unknown;
  metadata?: Record<string, string>;
  aiService?: unknown;
  tokenPolicy?: unknown;
  wasmPlugin?: unknown;
};

export type ServiceCatalogPort = {
  name?: string;
  port: number;
  protocol?: string;
  targetPort?: string;
};

export type ServiceCatalogEntry = {
  namespace: string;
  name: string;
  ports?: ServiceCatalogPort[];
};

export type BackendRow = BackendCluster & {
  endpointCount: number;
  healthyEndpointCount: number;
  unhealthyEndpointCount: number;
  serviceName: string;
  serviceKnown: boolean;
  status: "Ready" | "Warning" | "Failed" | "Unknown";
  policyCount: number;
  policyLabels: string[];
};

export type BackendsPayload = {
  backends: BackendRow[];
  services: ServiceCatalogEntry[];
};

function backendServiceName(backend: BackendCluster): string {
  return backend.metadata?.service || backend.name.split(":")[0] || backend.name;
}

function backendStatus(endpointCount: number, healthyCount: number): BackendRow["status"] {
  if (endpointCount === 0) return "Unknown";
  if (healthyCount === endpointCount) return "Ready";
  if (healthyCount === 0) return "Failed";
  return "Warning";
}

function backendPolicyLabels(backend: BackendCluster): string[] {
  return [
    backend.backendTlsValidation ? "TLS" : "",
    backend.sessionPersistence ? "Session" : "",
    backend.loadBalancing ? "LB" : "",
    backend.circuitBreaker ? "CB" : "",
    backend.healthCheck ? "Health" : "",
    backend.outlierDetection ? "Outlier" : "",
    backend.aiService ? "AI" : "",
    backend.tokenPolicy ? "Token" : "",
    backend.wasmPlugin ? "Wasm" : "",
  ].filter(Boolean);
}

function mapBackendRows(
  backends: BackendCluster[],
  services: ServiceCatalogEntry[],
): BackendRow[] {
  const serviceKeys = new Set(
    services.map((service) => `${service.namespace}/${service.name}`),
  );

  return backends.map((backend) => {
    const endpoints = Array.isArray(backend.endpoints) ? backend.endpoints : [];
    const healthyEndpointCount = endpoints.filter((endpoint) => endpoint.healthy).length;
    const serviceName = backendServiceName(backend);
    const policyLabels = backendPolicyLabels(backend);

    return {
      ...backend,
      endpointCount: endpoints.length,
      healthyEndpointCount,
      unhealthyEndpointCount: endpoints.length - healthyEndpointCount,
      serviceName,
      serviceKnown: serviceKeys.has(`${backend.namespace}/${serviceName}`),
      status: backendStatus(endpoints.length, healthyEndpointCount),
      policyCount: policyLabels.length,
      policyLabels,
    };
  });
}

export function backendsQueryOptions() {
  return {
    queryKey: ["backends"] as const,
    queryFn: async (): Promise<BackendsPayload> => {
      const [backendsResult, servicesResult] = await Promise.allSettled([
        controlplane.get<BackendCluster[]>("/v1/backends", { all: "true" }),
        controlplane.get<ServiceCatalogEntry[]>("/v1/service-catalog"),
      ]);

      if (backendsResult.status === "rejected") {
        throw backendsResult.reason instanceof Error
          ? backendsResult.reason
          : new Error("Failed to load backends");
      }

      const backends = Array.isArray(backendsResult.value) ? backendsResult.value : [];
      const services =
        servicesResult.status === "fulfilled" && Array.isArray(servicesResult.value)
          ? servicesResult.value
          : [];

      return {
        backends: mapBackendRows(backends, services),
        services,
      };
    },
    staleTime: STALE_TIME,
    gcTime: GC_TIME,
  };
}

export function useBackends(enabled = true) {
  const refetchInterval = useLiveRefetchInterval();
  return useQuery({
    ...backendsQueryOptions(),
    refetchOnWindowFocus: true,
    refetchInterval,
    enabled,
  }) as UseQueryResult<BackendsPayload>;
}

