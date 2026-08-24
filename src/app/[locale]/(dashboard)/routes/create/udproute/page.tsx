"use client";

import dynamic from "next/dynamic";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const UDPRouteForm = dynamic(() => import("@/components/resources/udproute-form").then((mod) => mod.UDPRouteForm), {
  loading: () => <PageSkeleton />,
});

export default function CreateUDPRoutePage() {
  const { push } = useLocalizedDashboardRouter();

  return (
    <UDPRouteForm
      mode="create"
      onSuccess={() => {
        push("/routes");
      }}
    />
  );
}
