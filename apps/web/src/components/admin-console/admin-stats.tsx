import { Link, type LinkProps } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { AltArrowRightIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { useCountingNumber } from "@/hooks/use-counting-number";
import { cn } from "@/lib/utils";
import { ADMIN_TONE_DOT, ADMIN_TONE_TEXT, type AdminTone } from "./admin-tone";

export interface AdminStat {
  key: string;
  label: string;
  value: ReactNode;
  /** A short line under the value ("3 vencem hoje", "+12% no mês"). */
  hint?: ReactNode;
  /** Colors the value and marks the label with a dot when it calls for attention. */
  tone?: AdminTone;
  /** Opens the list the number counts. */
  to?: LinkProps["to"];
  search?: LinkProps["search"];
}

/** A whole number shown as one ("12", 12): it counts to its new value when it changes. */
function CountingValue({ value }: { value: number }) {
  return Math.round(useCountingNumber(value));
}

function StatValue({ value }: { value: ReactNode }) {
  if (typeof value === "number" && Number.isInteger(value)) return <CountingValue value={value} />;
  if (typeof value === "string" && /^d+$/u.test(value))
    return <CountingValue value={Number(value)} />;
  return value;
}

function StatBody({ stat, linked }: { stat: AdminStat; linked: boolean }) {
  const tone = stat.tone;
  return (
    <>
      <span className="admin-stat-top">
        {tone === undefined || tone === "neutral" ? null : (
          <span aria-hidden="true" className={cn("size-2 rounded-full", ADMIN_TONE_DOT[tone])} />
        )}
        <span className="admin-stat-label">{stat.label}</span>
        {linked ? (
          <Icon icon={AltArrowRightIcon} aria-hidden="true" className="admin-stat-arrow" />
        ) : null}
      </span>
      <span className={cn("admin-stat-value", tone === undefined ? null : ADMIN_TONE_TEXT[tone])}>
        <StatValue value={stat.value} />
      </span>
      {stat.hint === undefined ? null : <span className="admin-stat-hint">{stat.hint}</span>}
    </>
  );
}

function StatCell({ stat }: { stat: AdminStat }) {
  if (stat.to === undefined) {
    return (
      <div className="admin-stat surface-card">
        <StatBody stat={stat} linked={false} />
      </div>
    );
  }
  return (
    <Link
      to={stat.to}
      {...(stat.search === undefined ? {} : { search: stat.search })}
      className="admin-stat admin-stat-link surface-card"
    >
      <StatBody stat={stat} linked />
    </Link>
  );
}

/**
 * The page's key numbers as a row of tiles, one surface each, so a number is read on its own.
 * A tile with `to` opens what it counts and shows an arrow on hover.
 */
export function AdminStats({ stats, label }: { stats: readonly AdminStat[]; label: string }) {
  return (
    <section aria-label={label} className="admin-stats motion-grid">
      {stats.map((stat) => (
        <StatCell key={stat.key} stat={stat} />
      ))}
    </section>
  );
}
