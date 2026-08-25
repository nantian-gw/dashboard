"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { tokenPolicyResourceToFormData } from "@/components/resources/tokenpolicy-form";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { useTokenPolicies } from "@/hooks/use-api/use-gateways";
import { PageStateCard } from "@/components/dashboard/page-state";

const TokenPolicyForm = dynamic(() => import("@/components/resources/tokenpolicy-form").then((mod) => mod.TokenPolicyForm), {
  loading: () => <PageSkeleton />,
});
import { type TokenPolicyRow } from "@/lib/admin-models";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

export default function EditTokenPolicyPage() {
  const t = useTranslations();
  const { push } = useLocalizedDashboardRouter();
  const params = useParams();
  const name = String(params.name || "");

  const { data, isLoading, error, refetch } = useTokenPolicies();

  let resourceData: Record<string, unknown> | null = null;
  if (data) {
    const policies = Array.isArray(data) ? data : data?.policies || [];
    const policy = policies.find(
      (p: TokenPolicyRow) => p.name === name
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
    <TokenPolicyForm
      mode="edit"
      initialData={tokenPolicyResourceToFormData(resourceData)}
      onSuccess={() => {
        push("/ai/token-policies");
      }}
    />
  );
}
