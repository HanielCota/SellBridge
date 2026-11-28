import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DataTable } from "@/components/data/data-table";
import { importErrorColumns } from "./import-error-columns";

describe("import error table", () => {
  it("lets a long reason wrap so the suggested categories stay readable", () => {
    const reason =
      "Categoria desconhecida: Cera. Categorias que existem: Acessórios, Beleza e cuidados pessoais";

    const markup = renderToStaticMarkup(
      <DataTable
        columns={importErrorColumns}
        data={[{ line: 4, location: "4", reason }]}
        caption="Erros da importação"
        getRowId={(row) => String(row.line)}
      />,
    );

    expect(markup).toMatch(
      /<span class="[^"]*whitespace-normal[^"]*">Categoria desconhecida: Cera/,
    );
  });
});
