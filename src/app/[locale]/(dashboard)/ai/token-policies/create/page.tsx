"use client";

import dynamic from "next/dynamic";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const TokenPolicyForm = dynamic(() => import("@/components/resources/tokenpolicy-form").then((mod) => mod.TokenPolicyForm), {
  loading: () => <PageSkeleton />,
});

export default function CreateTokenPolicyPage() {
  const { push } = useLocalizedDashboardRouter();
  return <TokenPolicyForm mode="create" onSuccess={() => push("/ai/token-policies")} />;
}
