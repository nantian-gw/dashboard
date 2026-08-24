"use client";

import dynamic from "next/dynamic";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const GRPCRouteForm = dynamic(() => import("@/components/resources/grpcroute-form").then((mod) => mod.GRPCRouteForm), {
  loading: () => <PageSkeleton />,
});

export default function CreateGRPCRoutePage() {
  const { push } = useLocalizedDashboardRouter();

  return (
    <GRPCRouteForm
      mode="create"
      onSuccess={() => {
        push("/routes");
      }}
    />
  );
}
