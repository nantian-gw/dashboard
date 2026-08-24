"use client";

import dynamic from "next/dynamic";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const AIServiceForm = dynamic(() => import("@/components/resources/aiservice-form").then((mod) => mod.AIServiceForm), {
  loading: () => <PageSkeleton />,
});

export default function CreateAIServicePage() {
  const { push } = useLocalizedDashboardRouter();
  return <AIServiceForm mode="create" onSuccess={() => push("/ai/services")} />;
}
