"use client";

import dynamic from "next/dynamic";
import PageSkeleton from "@/components/dashboard/page-skeleton";
import { useLocalizedDashboardRouter } from "@/lib/use-localized-dashboard-router";

const GatewayForm = dynamic(() => import("@/components/resources/gateway-form").then((mod) => mod.GatewayForm), {
  loading: () => <PageSkeleton />,
});

export default function CreateGatewayPage() {
  const { push } = useLocalizedDashboardRouter();
  return <GatewayForm mode="create" onSuccess={() => push("/gateways")} />;
}
