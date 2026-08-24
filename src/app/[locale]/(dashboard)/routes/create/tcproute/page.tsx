"use client";

import dynamic from "next/dynamic";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const TCPRouteForm = dynamic(() => import("@/components/resources/tcproute-form").then((mod) => mod.TCPRouteForm), {
  loading: () => <PageSkeleton />,
});

export default function CreateTCPRoutePage() {
  const { push } = useLocalizedDashboardRouter();

  return (
    <TCPRouteForm
      mode="create"
      onSuccess={() => {
        push("/routes");
      }}
    />
  );
}
