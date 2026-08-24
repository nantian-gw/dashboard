"use client";

import { useParams } from "next/navigation";
import dynamic from "next/dynamic";
import { useCallback } from "react";
import { useTranslations } from "next-intl";
import type { ReactElement } from "react";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";
import { useQuery } from "@tanstack/react-query";
import { controlplane } from "@/lib/api";
import { PageStateCard } from "@/components/dashboard/page-state";
import { Skeleton } from "@/components/ui/skeleton";
import { grpcRouteResourceToFormData } from "@/components/resources/grpcroute-form-codec";
import { httpRouteResourceToFormData } from "@/components/resources/httproute-form-codec";
import { tcpRouteResourceToFormData } from "@/components/resources/tcproute-form-codec";
import { tlsRouteResourceToFormData } from "@/components/resources/tlsroute-form-codec";
import { udpRouteResourceToFormData } from "@/components/resources/udproute-form-codec";

const GRPCRouteForm = dynamic(() => import("@/components/resources/grpcroute-form").then((mod) => mod.GRPCRouteForm), {
  loading: () => <Skeleton className="h-64 w-full" />,
});
const HTTPRouteForm = dynamic(() => import("@/components/resources/httproute-form").then((mod) => mod.HTTPRouteForm), {
  loading: () => <Skeleton className="h-64 w-full" />,
});
const TCPRouteForm = dynamic(() => import("@/components/resources/tcproute-form").then((mod) => mod.TCPRouteForm), {
  loading: () => <Skeleton className="h-64 w-full" />,
});
const TLSRouteForm = dynamic(() => import("@/components/resources/tlsroute-form").then((mod) => mod.TLSRouteForm), {
  loading: () => <Skeleton className="h-64 w-full" />,
});
const UDPRouteForm = dynamic(() => import("@/components/resources/udproute-form").then((mod) => mod.UDPRouteForm), {
  loading: () => <Skeleton className="h-64 w-full" />,
});

type SupportedRouteKind = "HTTPRoute" | "GRPCRoute" | "TCPRoute" | "TLSRoute" | "UDPRoute";
type RouteEditorInput = Parameters<typeof httpRouteResourceToFormData>[0];

type RouteEditorRenderer = (
  resource: Record<string, unknown>
) => ReactElement;

function createRouteEditors(onSuccess: () => void): Record<SupportedRouteKind, RouteEditorRenderer> {
  return {
    HTTPRoute: (resource) => (
      <HTTPRouteForm
        initialData={httpRouteResourceToFormData(resource as RouteEditorInput)}
        mode="edit"
        onSuccess={onSuccess}
      />
    ),
    GRPCRoute: (resource) => (
      <GRPCRouteForm
        initialData={grpcRouteResourceToFormData(resource as RouteEditorInput)}
        mode="edit"
        onSuccess={onSuccess}
      />
    ),
    TCPRoute: (resource) => (
      <TCPRouteForm
        initialData={tcpRouteResourceToFormData(resource as RouteEditorInput)}
        mode="edit"
        onSuccess={onSuccess}
      />
    ),
    TLSRoute: (resource) => (
      <TLSRouteForm
        initialData={tlsRouteResourceToFormData(resource as RouteEditorInput)}
        mode="edit"
        onSuccess={onSuccess}
      />
    ),
    UDPRoute: (resource) => (
      <UDPRouteForm
        initialData={udpRouteResourceToFormData(resource as RouteEditorInput)}
        mode="edit"
        onSuccess={onSuccess}
      />
    ),
  };
}

export default function EditRoutePage() {
  const t = useTranslations();
  const params = useParams();
  const namespace = String(params.namespace || "");
  const name = String(params.name || "");
  const kind = String(params.kind || "HTTPRoute");

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["route", "edit", kind, namespace, name],
    queryFn: () => controlplane.get(`/v1/resources/${kind.toLowerCase()}/${namespace}/${name}`),
    enabled: !!namespace && !!name,
  });

  const router = useLocalizedDashboardRouter();
  const handleSuccess = useCallback(() => {
    router.push(`/routes/${kind}/${namespace}/${name}`);
  }, [router, kind, namespace, name]);

  if (isLoading) {
    return (
      <div className="space-y-4 p-8">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <PageStateCard
        variant="error"
        title={t("states.load_failed")}
        description={error ? t("states.load_failed_description") : t("states.not_found_description")}
        detail={error instanceof Error ? error.message : undefined}
        actionLabel={t("states.retry")}
        onAction={() => void refetch()}
      />
    );
  }

  const routeEditors = createRouteEditors(handleSuccess);
  const renderEditor = routeEditors[kind as SupportedRouteKind];
  if (!renderEditor) {
    return (
      <PageStateCard
        variant="empty"
        title={t("states.no_data")}
        description={t("states.not_found_description")}
        detail={kind}
      />
    );
  }

  return renderEditor(data as Record<string, unknown>);
}
