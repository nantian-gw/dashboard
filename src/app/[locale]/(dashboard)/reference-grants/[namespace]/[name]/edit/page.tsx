"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { referenceGrantResourceToFormData } from "@/components/resources/referencegrant-form-codec";
import { useReferenceGrant } from "@/hooks/use-api/use-resources";
import { PageStateCard } from "@/components/dashboard/page-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const ReferenceGrantForm = dynamic(() => import("@/components/resources/referencegrant-form").then((mod) => mod.ReferenceGrantForm), {
  loading: () => <PageSkeleton />,
});

export default function EditReferenceGrantPage() {
  const t = useTranslations();
  const { push } = useLocalizedDashboardRouter();
  const params = useParams();
  const namespace = params.namespace as string;
  const name = params.name as string;

  const { data: grant, isLoading, error, refetch } = useReferenceGrant(namespace, name);

  if (isLoading) {
    return (
      <div className="space-y-4 p-8">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (error || !grant) {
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
    <ReferenceGrantForm
      mode="edit"
      initialData={referenceGrantResourceToFormData(grant)}
      onSuccess={() => {
        push(`/reference-grants/${namespace}/${name}`);
      }}
    />
  );
}
