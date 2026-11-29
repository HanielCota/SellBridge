import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { BrandLogo } from "@/components/brand/brand-logo";

export interface LegalSection {
  title: string;
  paragraphs: readonly string[];
}

interface LegalPageProps {
  title: string;
  updatedAt: string;
  intro: string;
  sections: readonly LegalSection[];
  footer?: ReactNode;
}

/** Plain, readable layout for the Terms of Use and the Privacy Policy. */
export function LegalPage({ title, updatedAt, intro, sections, footer }: LegalPageProps) {
  return (
    <div className="min-h-svh bg-surface-grouped">
      <header className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-5 py-6">
        <Link to="/" aria-label="SellBridge, página inicial">
          <BrandLogo className="text-xl" iconClassName="size-8" />
        </Link>
        <Link to="/cadastro" className="text-subhead font-medium text-brand-text">
          Criar conta
        </Link>
      </header>
      <main id="main-content" tabIndex={-1} className="mx-auto max-w-2xl space-y-8 px-4 pb-20">
        <div className="space-y-2 px-1">
          <h1 className="page-title">{title}</h1>
          <p className="text-sm text-muted-foreground">Última atualização: {updatedAt}</p>
          <p className="pt-2 text-body leading-relaxed">{intro}</p>
        </div>
        <div className="surface-card space-y-8 rounded-3xl bg-card px-5 py-8 sm:px-8">
          {sections.map((section) => (
            <section key={section.title} className="space-y-3">
              <h2 className="section-title">{section.title}</h2>
              {section.paragraphs.map((paragraph) => (
                <p key={paragraph} className="text-subhead leading-relaxed text-foreground/80">
                  {paragraph}
                </p>
              ))}
            </section>
          ))}
        </div>
        {footer}
      </main>
    </div>
  );
}
