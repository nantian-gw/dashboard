"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useQuery } from "@tanstack/react-query";
import { controlplane } from "@/lib/api";
import dynamic from "next/dynamic";
import { wasmPluginResourceToFormData } from "@/components/resources/wasmplugin-form";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { PageStateCard } from "@/components/dashboard/page-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const WasmPluginForm = dynamic(() => import("@/components/resources/wasmplugin-form").then((mod) => mod.WasmPluginForm), {
  loading: () => <PageSkeleton />,
});

export default function EditWasmPluginPage() {
  const t = useTranslations();
  const { push } = useLocalizedDashboardRouter();
  const params = useParams();
  const namespace = String(params.namespace || "default");
  const name = String(params.name || "");

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["wasmplugin", "edit", namespace, name],
    queryFn: () => controlplane.get(`/v1/resources/wasmplugin/${namespace}/${name}`),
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

  const formData = wasmPluginResourceToFormData(data as Record<string, unknown>);

  return (
    <WasmPluginForm
      initialData={formData}
      mode="edit"
      onSuccess={() => {
        push(`/wasm/plugins/${encodeURIComponent(name)}`);
      }}
    />
  );
}
