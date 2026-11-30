import type { ReactNode } from "react";
import { BrandLogo } from "@/components/brand/brand-logo";
import { ThemeSwitch } from "@/components/theme/theme-switch";

const COPYRIGHT_YEAR = new Date().getFullYear();

/** The centered frame of the sign-in pages: logo, the page in one card, theme switch and footer. */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-svh flex-col bg-surface-grouped">
      <header className="flex justify-end px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-4 sm:px-6">
        <ThemeSwitch />
      </header>
      <main
        id="main-content"
        tabIndex={-1}
        className="flex flex-1 flex-col items-center px-4 pt-[6svh] pb-16 sm:pt-[10svh]"
      >
        <div className="flex w-full max-w-md flex-col items-center md:has-[[data-auth-wide]]:max-w-4xl">
          <BrandLogo
            className="motion-rise mb-8 text-2xl"
            iconClassName="motion-logo-pop size-10"
          />
          <div className="motion-rise surface-card w-full overflow-hidden rounded-3xl bg-card px-5 py-8 [--enter-delay:60ms] sm:px-8 md:has-[[data-auth-wide]]:p-0">
            {children}
          </div>
        </div>
      </main>
      <footer className="px-4 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-center text-xs text-muted-foreground">
        © {COPYRIGHT_YEAR} SellBridge
      </footer>
    </div>
  );
}
