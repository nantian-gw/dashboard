"use client";

import { useMemo, useState } from "react";
import { useAtomValue } from "jotai";
import { useTranslations } from "next-intl";
import { Network, ShieldCheck } from "lucide-react";
import { EmptyTableRow, PageStateCard } from "@/components/dashboard/page-state";
import { StatusBadge } from "@/components/dashboard/status-badge";
import { KpiCard } from "@/components/dashboard/kpi-card";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { searchAtom } from "@/lib/store";
import { useBackends, type BackendRow } from "@/hooks/use-api/use-backends";

const protocolOrder = ["HTTP", "GRPC", "TCP", "UDP", "TLS"];

function matchesSearch(backend: BackendRow, search: string): boolean {
  if (!search) return true;
  const haystack = [
    backend.name,
    backend.namespace,
    backend.protocol,
    backend.serviceName,
    backend.status,
    ...backend.policyLabels,
    ...(backend.endpoints ?? []).map((endpoint) => `${endpoint.address}:${endpoint.port}`),
  ].join(" ");
  return haystack.toLowerCase().includes(search.toLowerCase());
}

function formatEndpointSummary(backend: BackendRow): string {
  if (backend.endpointCount === 0) return "—";
  return `${backend.healthyEndpointCount}/${backend.endpointCount}`;
}

export default function BackendsPage() {
  const t = useTranslations();
  const search = useAtomValue(searchAtom);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">{t("pages.backends.title")}</h1>
        <p className="text-muted-foreground">{t("pages.backends.subtitle")}</p>
      </div>
      <BackendsContent search={search} />
    </div>
  );
}

function BackendsContent({ search }: { search: string }) {
  const t = useTranslations();
  const { data, isLoading, error, refetch } = useBackends();
  const [protocolFilter, setProtocolFilter] = useState<string>("all");

  const rows = useMemo(() => data?.backends ?? [], [data]);
  const protocols = useMemo(
    () =>
      [...new Set(rows.map((row) => row.protocol).filter(Boolean))].sort(
        (left, right) =>
          protocolOrder.indexOf(left) - protocolOrder.indexOf(right) ||
          left.localeCompare(right),
      ),
    [rows],
  );
  const filtered = useMemo(
    () =>
      rows.filter((backend) => {
        if (protocolFilter !== "all" && backend.protocol !== protocolFilter) {
          return false;
        }
        return matchesSearch(backend, search);
      }),
    [protocolFilter, rows, search],
  );

  const healthyEndpointCount = rows.reduce(
    (sum, backend) => sum + backend.healthyEndpointCount,
    0,
  );
  const unhealthyEndpointCount = rows.reduce(
    (sum, backend) => sum + backend.unhealthyEndpointCount,
    0,
  );
  const policyBackends = rows.filter((backend) => backend.policyCount > 0).length;

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, index) => (
            <Card key={index}>
              <CardHeader className="pb-2">
                <Skeleton className="h-4 w-24" />
              </CardHeader>
              <CardContent>
                <Skeleton className="h-8 w-16" />
              </CardContent>
            </Card>
          ))}
        </div>
        <Skeleton className="h-72 w-full" />
      </div>
    );
  }

  if (error) {
    return (
      <PageStateCard
        variant="error"
        title={t("states.load_failed")}
        description={t("states.load_failed_description")}
        detail={(error as Error).message}
        actionLabel={t("states.retry")}
        onAction={() => void refetch()}
      />
    );
  }

  return (
    <>
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <KpiCard label={`${t("labels.total")} ${t("labels.backends")}`} value={rows.length} />
        <KpiCard label={t("labels.healthy_endpoints")} value={healthyEndpointCount} />
        <KpiCard label={t("labels.unhealthy_endpoints")} value={unhealthyEndpointCount} />
        <KpiCard label={t("labels.configured_policies")} value={policyBackends} />
      </div>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-base">{t("pages.backends.table_title")}</CardTitle>
            <p className="text-sm text-muted-foreground">
              {t("pages.backends.table_subtitle", { count: filtered.length })}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {["all", ...protocols].map((protocol) => (
              <button
                key={protocol}
                type="button"
                className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                  protocolFilter === protocol
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background hover:bg-muted"
                }`}
                onClick={() => setProtocolFilter(protocol)}
              >
                {protocol === "all" ? t("labels.all") : protocol}
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("labels.backend")}</TableHead>
                <TableHead>{t("labels.service")}</TableHead>
                <TableHead>{t("labels.protocol")}</TableHead>
                <TableHead>{t("labels.endpoints")}</TableHead>
                <TableHead>{t("labels.policies")}</TableHead>
                <TableHead>{t("labels.status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((backend) => (
                <TableRow key={`${backend.namespace}/${backend.name}`}>
                  <TableCell>
                    <div className="font-medium">{backend.name}</div>
                    <div className="text-xs text-muted-foreground">{backend.namespace}</div>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Network className="h-4 w-4 text-muted-foreground" />
                      <span>{backend.serviceName}</span>
                      {backend.serviceKnown && (
                        <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{backend.protocol || "Unknown"}</Badge>
                  </TableCell>
                  <TableCell>
                    <span className="font-mono text-sm">
                      {formatEndpointSummary(backend)}
                    </span>
                    <span className="ml-1 text-xs text-muted-foreground">
                      {t("labels.healthy")}
                    </span>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {backend.policyLabels.length > 0 ? (
                        backend.policyLabels.map((label) => (
                          <Badge key={label} variant="secondary">
                            {label}
                          </Badge>
                        ))
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={backend.status} />
                  </TableCell>
                </TableRow>
              ))}
              {filtered.length === 0 && (
                <EmptyTableRow
                  colSpan={6}
                  title={t("states.no_results")}
                  description={t("states.no_results_description")}
                />
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}

