import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { NotFound } from "@/components/feedback/not-found";
import { THEME_COLORS, themeInitScript } from "@/components/theme/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import appCss from "@/styles.css?url";
import { assetRecoveryScript } from "@/lib/asset-recovery";
import { hydrationWatchdogScript } from "@/lib/hydration-watchdog";
import { SITE_SHARE_META, shareMeta } from "@/lib/share-meta";

interface RouterContext {
  queryClient: QueryClient;
}

export const Route = createRootRouteWithContext<RouterContext>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      // `viewport-fit=cover` lets the fixed bars reach under the notch; they pad by the safe areas.
      {
        name: "viewport",
        content:
          "width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content",
      },
      { name: "color-scheme", content: "dark light" },
      // Only a starting value: the init script sets the theme of the saved choice or the device.
      { name: "theme-color", content: THEME_COLORS.light },
      ...SITE_SHARE_META,
      ...shareMeta({
        title: "SellBridge",
        description:
          "Conecte suas lojas, publique produtos de fornecedores e acompanhe suas vendas.",
      }),
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", type: "image/x-icon", href: "/favicon.ico" },
      { rel: "icon", type: "image/svg+xml", sizes: "any", href: "/favicon.svg" },
      { rel: "apple-touch-icon", sizes: "180x180", href: "/apple-touch-icon.png" },
      { rel: "manifest", href: "/site.webmanifest" },
    ],
  }),
  component: RootComponent,
  // A URL outside every layout has no <main>: without one the skip link led nowhere. Inner
  // routes keep the plain default inside their layout's own main.
  notFoundComponent: () => (
    <main id="main-content" tabIndex={-1}>
      <NotFound />
    </main>
  ),
});

function RootComponent() {
  // Marks the moment React owns the page; end-to-end tests wait for it before typing.
  useEffect(() => {
    document.documentElement.dataset.hydrated = "true";
  }, []);
  // Dev-only element picker: hover an element and press Ctrl+C to copy its component and source.
  // Browsers driven by tests (Playwright sets navigator.webdriver) skip it: its overlay canvas sits
  // outside every landmark and fails the accessibility checks. A failed load stays visible as an
  // unhandled rejection in the dev console.
  useEffect(() => {
    async function loadElementPicker() {
      await import("react-grab");
    }
    if (import.meta.env.DEV && !navigator.webdriver) {
      void loadElementPicker();
    }
  }, []);
  return (
    <RootDocument>
      <Outlet />
    </RootDocument>
  );
}

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        {/*
          The function's source text differs between the server and the client bundles; the
          script already ran from the server HTML, so the client's copy is never used.
        */}
        <script
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: assetRecoveryScript }}
        />
        <script
          suppressHydrationWarning
          dangerouslySetInnerHTML={{
            __html: hydrationWatchdogScript(import.meta.env.VITE_BUILD_ID ?? "development"),
          }}
        />
        <HeadContent />
        {/* After the head tags, so the theme-color meta it updates already exists. */}
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-svh bg-background font-sans text-foreground antialiased">
        <a href="#main-content" className="skip-link">
          Pular para o conteúdo
        </a>
        {/* A short delay keeps tooltips from flashing while the pointer only passes over a control. */}
        <TooltipProvider delayDuration={300}>{children}</TooltipProvider>
        <Toaster />

        <Scripts />
      </body>
    </html>
  );
}
