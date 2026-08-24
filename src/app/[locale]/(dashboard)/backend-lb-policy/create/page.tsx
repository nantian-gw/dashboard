"use client";

import dynamic from "next/dynamic";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const BackendLbPolicyForm = dynamic(() => import("@/components/resources/backendlbpolicy-form").then((mod) => mod.BackendLbPolicyForm), {
  loading: () => <PageSkeleton />,
});

export default function CreateBackendLbPolicyPage() {
  const { push } = useLocalizedDashboardRouter();
  return (
    <BackendLbPolicyForm
      mode="create"
      onSuccess={() => {
        push("/backend-lb-policy");
      }}
    />
  );
}
