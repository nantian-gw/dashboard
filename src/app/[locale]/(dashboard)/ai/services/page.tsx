"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useAIServices } from "@/hooks/use-api/use-ai";
import { LocalizedLink } from "@/components/dashboard/localized-link";
import { PageStateCard } from "@/components/dashboard/page-state";
import { ModelCard } from "@/components/ai/model-card";
import { ModelSelector } from "@/components/ai/model-selector";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Plus } from "lucide-react";

export default function AIServicesPage() {
  const t = useTranslations();
  const { data, isLoading, error, refetch } = useAIServices();
  const [selectedModel, setSelectedModel] = useState("all");

  const services = Array.isArray(data) ? data : [];
  const models = [...new Set(services.map((s) => s.model))].sort();

  const filtered =
    selectedModel === "all"
      ? services
      : services.filter((s) => s.model === selectedModel);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">{t("pages.ai.services.title")}</h1>
        <p className="text-muted-foreground">{t("pages.ai.services.subtitle")}</p>
      </div>

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-sm text-muted-foreground">{t("ai.filter_by_model")}:</span>
          <ModelSelector
            models={models}
            selected={selectedModel}
            onSelect={setSelectedModel}
          />
        </div>
        <LocalizedLink href="/ai/services/create">
          <Button size="sm">
            <Plus className="h-4 w-4 mr-1" />
            {t("actions.create_ai_service")}
          </Button>
        </LocalizedLink>
      </div>

      {isLoading && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i}>
              <CardHeader className="pb-3">
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-3 w-20" />
              </CardHeader>
              <CardContent>
                <Skeleton className="h-4 w-24" />
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {error && (
        <PageStateCard
          variant="error"
          title={t("states.load_failed")}
          description={t("states.load_failed_description")}
          detail={(error as Error).message}
          actionLabel={t("states.retry")}
          onAction={() => void refetch()}
        />
      )}

      {data && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((service) => (
            <ModelCard key={`${service.namespace}-${service.name}`} service={service} />
          ))}
          {filtered.length === 0 && (
            <PageStateCard
              variant="empty"
              title={t("states.no_results")}
              description={t("states.no_results_description")}
              className="col-span-full"
            />
          )}
        </div>
      )}
    </div>
  );
}
