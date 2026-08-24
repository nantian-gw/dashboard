"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { gatewayResourceToFormData } from "@/components/resources/gateway-form-codec";
import { PageStateCard } from "@/components/dashboard/page-state";
import { controlplane } from "@/lib/api";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const GatewayForm = dynamic(() => import("@/components/resources/gateway-form").then((mod) => mod.GatewayForm), {
  loading: () => <PageSkeleton />,
});

export default function EditGatewayPage() {
  const t = useTranslations();
  const { push } = useLocalizedDashboardRouter();
  const params = useParams();
  const namespace = String(params.namespace || "");
  const name = String(params.name || "");

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["gateway", "edit", namespace, name],
    queryFn: () => controlplane.get(`/v1/resources/gateway/${namespace}/${name}`),
    enabled: !!namespace && !!name,
  });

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

  const formData = gatewayResourceToFormData(data as Record<string, unknown>);

  return (
    <GatewayForm
      initialData={formData}
      mode="edit"
      onSuccess={() => {
        push(`/gateways/${namespace}/${name}`);
      }}
    />
  );
}
