import { useLocale } from "next-intl";
import { useRouter } from "next/navigation";
import { localizeDashboardPath } from "@/lib/dashboard-navigation";

export function useLocalizedDashboardRouter() {
  const locale = useLocale();
  const router = useRouter();

  const push = (href: string, options?: Parameters<typeof router.push>[1]) => {
    const localizedHref = localizeDashboardPath(locale, href);
    router.push(localizedHref, options);
  };

  const replace = (href: string, options?: Parameters<typeof router.replace>[1]) => {
    const localizedHref = localizeDashboardPath(locale, href);
    router.replace(localizedHref, options);
  };

  const prefetch = (href: string, options?: Parameters<typeof router.prefetch>[1]) => {
    const localizedHref = localizeDashboardPath(locale, href);
    return router.prefetch(localizedHref, options);
  };

  return { push, replace, prefetch };
}
