"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { aiserviceResourceToFormData } from "@/components/resources/aiservice-form";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { useAIServices } from "@/hooks/use-api/use-ai";
import { PageStateCard } from "@/components/dashboard/page-state";

const AIServiceForm = dynamic(() => import("@/components/resources/aiservice-form").then((mod) => mod.AIServiceForm), {
  loading: () => <PageSkeleton />,
});
import { type AIServiceSummary } from "@/hooks/use-api/use-ai";
import { type ManagedResource } from "@/lib/admin-models";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

export default function EditAIServicePage() {
  const t = useTranslations();
  const { push } = useLocalizedDashboardRouter();
  const params = useParams();
  const namespace = String(params.namespace || "");
  const name = String(params.name || "");

  const { data, isLoading, error, refetch } = useAIServices();

  let resourceData: unknown = null;
  if (data) {
    const services = Array.isArray(data) ? data : [];
    const service = services.find(
      (s: AIServiceSummary) => s.name === name && (!namespace || s.namespace === namespace)
    );
    resourceData = service || null;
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
    <AIServiceForm
      mode="edit"
      initialData={aiserviceResourceToFormData(resourceData as ManagedResource)}
      onSuccess={() => {
        push("/ai/services");
      }}
    />
  );
}
