"use client";

import dynamic from "next/dynamic";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const TLSRouteForm = dynamic(() => import("@/components/resources/tlsroute-form").then((mod) => mod.TLSRouteForm), {
  loading: () => <PageSkeleton />,
});

export default function CreateTLSRoutePage() {
  const { push } = useLocalizedDashboardRouter();

  return (
    <TLSRouteForm
      mode="create"
      onSuccess={() => {
        push("/routes");
      }}
    />
  );
}
