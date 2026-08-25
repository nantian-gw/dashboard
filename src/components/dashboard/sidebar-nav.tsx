"use client";

import { memo } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { LocalizedLink } from "@/components/dashboard/localized-link";
import { useDashboardCapabilitiesState } from "@/components/dashboard/dashboard-capabilities-provider";
import { cn } from "@/lib/utils";
import { dashboardPlugins } from "@/plugins/registry";
import { getEnabledNavItems } from "@/plugins/types";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Menu } from "lucide-react";

function normalizePathname(pathname: string) {
  const [, firstSegment, ...rest] = pathname.split("/");
  if (firstSegment === "en" || firstSegment === "zh") {
    return `/${rest.join("/")}` || "/";
  }
  return pathname || "/";
}

function isActivePath(pathname: string, href: string) {
  const normalized = normalizePathname(pathname);
  return normalized === href || normalized.startsWith(`${href}/`);
}

const NavContent = memo(function NavContent() {
  const t = useTranslations();
  const pathname = usePathname();
  const { capabilities } = useDashboardCapabilitiesState();
  const enabledHrefs = new Set(
    getEnabledNavItems(dashboardPlugins, capabilities).map((item) => item.href)
  );
  const navGroups = dashboardPlugins
    .map((plugin) => ({
      id: plugin.id,
      items: plugin.navItems.filter((item) => enabledHrefs.has(item.href)),
    }))
    .filter((group) => group.items.length > 0);

  return (
    <nav className="flex h-full flex-col gap-4 overflow-y-auto p-4">
      <div className="mb-4 px-2">
        <h1 className="text-lg font-semibold">Nantian Gateway</h1>
        <p className="text-xs text-muted-foreground">{t("shell.brand_subtitle")}</p>
      </div>

      {navGroups.map((group) => (
        <div key={group.id} className="space-y-1">
          <p className="px-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t(`nav.groups.${group.id}`)}
          </p>
          {group.items.map((item) => {
            const Icon = item.icon;
            const isActive = isActivePath(pathname, item.href);
            return (
              <LocalizedLink
                key={item.href}
                href={item.href}
                prefetch={false}
                queryPrewarm={false}
              >
                <Button
                  variant={isActive ? "secondary" : "ghost"}
                  className={cn(
                    "h-9 w-full justify-start gap-2 px-2",
                    isActive && "bg-muted font-medium"
                  )}
                >
                  <Icon className="h-4 w-4" />
                  <span className="truncate">{t(item.labelKey)}</span>
                </Button>
              </LocalizedLink>
            );
          })}
        </div>
      ))}
    </nav>
  );
});

export function SidebarNav() {
  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r bg-card md:flex">
      <NavContent />
    </aside>
  );
}

export function MobileSidebarNav() {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="shrink-0 md:hidden">
          <Menu className="h-5 w-5" />
          <span className="sr-only">Open navigation</span>
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="w-64 p-0">
        <NavContent />
      </SheetContent>
    </Sheet>
  );
}
