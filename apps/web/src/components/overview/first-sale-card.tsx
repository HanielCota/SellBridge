import { GraphNewUpIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";

/**
 * Before the first sale the numbers would all be zero: this says where they will appear instead,
 * over a faint dashed line that hints at the chart to come.
 */
export function FirstSaleCard() {
  return (
    <section
      aria-labelledby="first-sale-title"
      className="surface-card relative grid min-h-80 content-start overflow-hidden rounded-3xl bg-card p-6 sm:p-7"
    >
      <svg
        viewBox="0 0 600 200"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 w-full text-brand"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="first-sale-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="currentColor" stopOpacity="0.14" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path
          d="M0,170 C60,160 90,150 140,140 S230,120 280,110 S380,70 430,72 S530,40 600,30 L600,200 L0,200Z"
          fill="url(#first-sale-fill)"
        />
        <path
          d="M0,170 C60,160 90,150 140,140 S230,120 280,110 S380,70 430,72 S530,40 600,30"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.7"
          strokeWidth="2"
          strokeDasharray="2 6"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="relative max-w-md">
        <p className="mb-2.5 inline-flex items-center gap-1.5 text-footnote font-medium text-brand-text">
          <Icon icon={GraphNewUpIcon} className="size-3.5" aria-hidden="true" />
          Seus números
        </p>
        <h2 id="first-sale-title" className="font-heading text-2xl font-semibold tracking-tight">
          Sua primeira venda aparece aqui
        </h2>
        <p className="mt-1.5 text-pretty text-muted-foreground">
          Assim que um pedido entrar, você acompanha receita, lucro e o que mais vende.
        </p>
      </div>
    </section>
  );
}
