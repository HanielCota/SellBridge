import type { ProblemSearchParams } from "@sellbridge/shared/schemas";
import type { AdminTab } from "@/components/admin-console";

/** The open and resolved problems, then the server's full log history ("Registros"). */
export function problemPageTabs(search?: ProblemSearchParams): AdminTab[] {
  return [
    {
      key: "open",
      label: "Em aberto",
      link: { to: "/admin/problemas", search: { ...search, status: "open" } },
    },
    {
      key: "resolved",
      label: "Resolvidos",
      link: { to: "/admin/problemas", search: { ...search, status: "resolved" } },
    },
    { key: "logs", label: "Registros", link: { to: "/admin/problemas/registros" } },
  ];
}
