"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { backendTlsResourceToFormData } from "@/components/resources/backendtls-form-codec";
import { useBackendTls } from "@/hooks/use-api/use-gateways";
import { type BackendTlsPolicyRow } from "@/lib/admin-models";
import { PageStateCard } from "@/components/dashboard/page-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const BackendTlsForm = dynamic(() => import("@/components/resources/backendtls-form").then((mod) => mod.BackendTlsForm), {
  loading: () => <PageSkeleton />,
});

export default function EditBackendTlsPage() {
  const t = useTranslations();
  const { push } = useLocalizedDashboardRouter();
  const params = useParams();
  const namespace = String(params.namespace || "");
  const name = String(params.name || "");

  const { data, isLoading, error, refetch } = useBackendTls();

  let resourceData: Record<string, unknown> | null = null;
  if (data) {
    const policies = Array.isArray(data) ? data : data?.policies || [];
    const policy = policies.find(
      (p: BackendTlsPolicyRow) => p.name === name && p.namespace === namespace
    );
    resourceData = policy || null;
  }

  if (isLoading) {
    return (
      <div className="space-y-4 p-8">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (error || !resourceData) {
    return (
      <PageStateCard
        variant="error"
        title={t("states.load_failed")}
        description={error ? t("states.load_failed_description") : t("states.not_found_description")}
        detail={error ? (error as Error).message : undefined}
        actionLabel={t("states.retry")}
        onAction={() => void refetch()}
      />
    );
  }

  return (
    <BackendTlsForm
      mode="edit"
      initialData={backendTlsResourceToFormData(resourceData)}
      onSuccess={() => {
        push(`/backend-tls/${namespace}/${name}`);
      }}
    />
  );
}
