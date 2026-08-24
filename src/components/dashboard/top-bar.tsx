"use client";

import { TopBarActions } from "@/components/dashboard/top-bar-actions";
import { TopBarLocaleSwitcher } from "@/components/dashboard/top-bar-locale-switcher";
import { TopBarPageTitle } from "@/components/dashboard/top-bar-page-title";
import { MobileSidebarNav } from "@/components/dashboard/sidebar-nav";

export function TopBar() {
  return (
    <header className="flex h-14 items-center gap-2 border-b bg-card px-3 md:gap-4 md:px-6">
      <MobileSidebarNav />
      <TopBarPageTitle />
      <div className="flex-1" />
      <TopBarActions />
      <TopBarLocaleSwitcher />
    </header>
  );
}
