"use client";

import dynamic from "next/dynamic";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const HTTPRouteForm = dynamic(() => import("@/components/resources/httproute-form").then((mod) => mod.HTTPRouteForm), {
  loading: () => <PageSkeleton />,
});

export default function CreateRoutePage() {
  const { push } = useLocalizedDashboardRouter();
  return <HTTPRouteForm mode="create" onSuccess={() => push("/routes")} />;
}
