import { AltArrowDownIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { emojisRemovedNotice } from "@sellbridge/shared/emoji";
import { findSourceLine, SPREADSHEET_KIND_LABEL } from "@sellbridge/shared/catalog-spreadsheet";
import {
  PRODUCT_CSV_TEMPLATE,
  stockCappedNotice,
  zerosRestoredNotice,
  type ProductCsvError,
} from "@sellbridge/shared/product-csv";
import { type ReactNode, useRef } from "react";
import { DataTable } from "@/components/data/data-table";
import { AdminPanel } from "@/components/admin-console";
import { FormErrorAlert } from "@/components/form/form-feedback";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { pluralize } from "@/components/catalog/bulk-publish-parts";
import { pausedListingsLabel } from "@/features/admin-suppliers/catalog-status";
import { useProductCsv, type SpreadsheetSummary } from "@/features/admin-suppliers/use-product-csv";
import { errorMessage } from "@/lib/errors";
import { ACTION_ICONS } from "@/components/icons/action-icons";
import { importErrorColumns, type ImportError } from "./import-error-columns";

/** Spreadsheet imports report the original sheet row and SKU instead of the generated CSV line. */
function locateErrors(
  errors: readonly ProductCsvError[],
  summary: SpreadsheetSummary | null,
): ImportError[] {
  return errors.map((error) => {
    const source = summary == null ? null : findSourceLine(summary.lines, error.line);
    if (source == null) {
      return { ...error, location: String(error.line) };
    }
    return { ...error, location: `${source.source}, linha ${source.rowNumber} (${source.sku})` };
  });
}

function SpreadsheetSummaryNotice({ summary }: { summary: SpreadsheetSummary }) {
  const unmatched = summary.unmatchedListingSkus;
  return (
    <Alert>
      <AlertDescription className="space-y-2">
        <ul className="list-disc space-y-1 pl-4">
          {summary.sources.map((source) => (
            <li key={source.source}>
              {SPREADSHEET_KIND_LABEL[source.kind]}: {source.source}
            </li>
          ))}
        </ul>
        <p>
          {pluralize(summary.productCount, "produto lido", "produtos lidos")} da planilha do
          fornecedor; {summary.enrichedCount.toLocaleString("pt-BR")}{" "}
          {summary.enrichedCount === 1 ? "completado" : "completados"} com preço, título, descrição
          e imagens da Shopee.
        </p>
        {unmatched.length > 0 ? (
          <details>
            <summary className="cursor-pointer">
              {unmatched.length === 1
                ? "1 SKU da Shopee não existe no catálogo do fornecedor e será ignorado"
                : `${unmatched.length.toLocaleString("pt-BR")} SKUs da Shopee não existem no catálogo do fornecedor e serão ignorados`}
            </summary>
            <p className="mt-2 break-words font-mono text-xs">{unmatched.join(", ")}</p>
          </details>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

const DownloadIcon = ACTION_ICONS.downloadFile.icon;
const ChooseFileIcon = ACTION_ICONS.importProducts.icon;

function withLeadingSpace(sentence: string | null): string {
  return sentence === null ? "" : ` ${sentence}`;
}

/** What imports anyway but still needs a hand, such as a product left without a category. */
function ImportNotices({ notices }: { notices: readonly ImportError[] }) {
  if (notices.length === 0) {
    return null;
  }
  return (
    <Alert>
      <AlertDescription>
        <ul className="space-y-1">
          {notices.map((notice, index) => (
            <li key={`${notice.line}-${index}`}>
              <strong className="text-foreground">Linha {notice.location}:</strong> {notice.reason}
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

function CsvPreview({ importer }: { importer: ReturnType<typeof useProductCsv> }) {
  const result = importer.preview.data;
  if (!result) {
    return (
      <p className="text-sm text-muted-foreground">
        Escolha um arquivo e gere a prévia antes de importar.
      </p>
    );
  }
  return (
    <div className="space-y-4" aria-live="polite">
      <Alert>
        <AlertDescription>
          {result.created} produtos serão criados e {result.updated} atualizados.{" "}
          {result.errors.length} linhas com erro.
          {withLeadingSpace(emojisRemovedNotice(result.emojisRemoved))}
          {withLeadingSpace(stockCappedNotice(result.stockCapped))}
          {withLeadingSpace(zerosRestoredNotice(result.zerosRestored))}
        </AlertDescription>
      </Alert>
      {result.errors.length > 0 ? (
        <>
          <FormErrorAlert message="Corrija as linhas com erro e escolha o arquivo de novo. Nada é importado enquanto houver erro." />
          <DataTable
            bare
            columns={importErrorColumns}
            data={locateErrors(result.errors, importer.summary)}
            caption="Erros da importação"
            getRowId={(row) => String(row.line)}
            renderMobileRow={(row) => (
              <p>
                <strong>Linha {row.location}:</strong> {row.reason}
              </p>
            )}
          />
        </>
      ) : null}
      <ImportNotices notices={locateErrors(result.notices, importer.summary)} />
      <Button
        disabled={
          result.errors.length > 0 ||
          importer.apply.isPending ||
          importer.preview.isPending ||
          importer.isReading
        }
        onClick={importer.confirm}
      >
        {importer.apply.isPending ? "Importando…" : "Confirmar importação"}
      </Button>
    </div>
  );
}

function TemplateDownload() {
  return (
    <Button asChild variant="outline" size="sm">
      <a
        href={`data:text/csv;charset=utf-8,${encodeURIComponent(PRODUCT_CSV_TEMPLATE)}`}
        download="modelo-produtos.csv"
      >
        <Icon icon={DownloadIcon} aria-hidden="true" />
        Baixar modelo CSV
      </a>
    </Button>
  );
}

function Folded({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="group text-sm">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-lg font-medium outline-none focus-visible:ring-4 focus-visible:ring-ring/30 [&::-webkit-details-marker]:hidden">
        {summary}
        <Icon
          icon={AltArrowDownIcon}
          className="size-3.5 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none"
          aria-hidden="true"
        />
      </summary>
      <div className="mt-2 space-y-2">{children}</div>
    </details>
  );
}

/** How to fill the files, folded: the team reads it once, then only picks the file. */
function CsvInstructions({ categories }: { categories: { name: string; slug: string }[] }) {
  return (
    <div className="space-y-3">
      <Folded summary="Como preencher">
        <p className="text-muted-foreground">
          Planilhas .xlsx: envie o catálogo do fornecedor exportado da EnvioVelox (SKU, Nome
          produto, Preço de venda, Estoque) e, se quiser, a planilha de anúncios da Shopee junto. O
          custo vem do Preço de custo ou, se estiver zerado, do Preço de venda do fornecedor; pelo
          SKU, a Shopee completa preço sugerido, título, descrição e imagens.
        </p>
        <p className="text-muted-foreground">
          CSV: use custo em reais (12,90 ou 12.90), categoria pelo nome ou pelo identificador da
          lista abaixo (Moda feminina ou moda-feminina) e imagens separadas por |. Ativo aceita sim
          ou nao; vazio mantém a situação atual. Sem preço sugerido, o valor atual é mantido; novos
          produtos usam acréscimo de 50% e final ,90.
        </p>
        <p className="text-muted-foreground">
          Para o Mercado Livre, preencha marca, modelo e gtin (código de barras com 8, 12, 13 ou 14
          dígitos), o peso da embalagem em gramas (peso_g) e as medidas em centímetros (altura_cm,
          largura_cm, comprimento_cm). Muitas categorias recusam o anúncio sem marca e modelo. Uma
          célula vazia mantém o valor que o produto já tem.
        </p>
      </Folded>
      <Folded summary="Categorias disponíveis">
        <ul className="space-y-1">
          {categories.map((category) => (
            <li key={category.slug}>
              {category.name}: <code>{category.slug}</code>
            </li>
          ))}
          {categories.length === 0 ? (
            <li>Sem categorias cadastradas. Deixe a coluna vazia.</li>
          ) : null}
        </ul>
      </Folded>
    </div>
  );
}

/** The app's own button over a hidden picker: the native one follows the OS, not the app. */
function CsvFileField({
  pending,
  fileName,
  onSelect,
}: {
  pending: boolean;
  fileName: string;
  onSelect: (files: FileList | null) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  return (
    <div className="grid gap-2">
      <Label htmlFor="product-csv">Arquivo CSV (UTF-8) ou planilhas .xlsx</Label>
      <input
        ref={fileInput}
        id="product-csv"
        type="file"
        multiple
        accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        className="sr-only"
        disabled={pending}
        onChange={(event) => onSelect(event.target.files)}
      />
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => fileInput.current?.click()}
        >
          <Icon icon={ChooseFileIcon} aria-hidden="true" />
          Escolher arquivos
        </Button>
        <span className="min-w-0 truncate text-sm text-muted-foreground">
          {fileName || "Nenhum arquivo escolhido"}
        </span>
      </div>
    </div>
  );
}

export function ProductCsvImport({
  supplierId,
  categories,
}: {
  supplierId: string;
  categories: { name: string; slug: string }[];
}) {
  const importer = useProductCsv(supplierId, categories);
  const pending = importer.isReading || importer.preview.isPending || importer.apply.isPending;
  const error =
    importer.fileError ??
    (importer.preview.isError ? errorMessage(importer.preview.error) : null) ??
    (importer.apply.isError ? errorMessage(importer.apply.error) : null);
  return (
    <AdminPanel
      title="Importar produtos"
      description="CSV ou planilhas .xlsx, até 1.000 produtos. Códigos que já existem são atualizados."
      actions={<TemplateDownload />}
    >
      <div className="space-y-4" aria-busy={pending}>
        <CsvInstructions categories={categories} />
        <CsvFileField
          pending={pending}
          fileName={importer.fileName}
          onSelect={(files) => void importer.selectFiles(files)}
        />
        {importer.summary ? <SpreadsheetSummaryNotice summary={importer.summary} /> : null}
        <Button
          variant="secondary"
          disabled={!importer.canPreview || pending}
          onClick={importer.generatePreview}
        >
          {pending ? "Processando…" : "Gerar prévia"}
        </Button>
        <FormErrorAlert message={error} />
        {importer.apply.isSuccess ? (
          <Alert>
            <AlertDescription>
              Importação concluída: {importer.apply.data.created} criados e{" "}
              {importer.apply.data.updated} atualizados
              {importer.apply.data.pausedTargets > 0
                ? ` · ${pausedListingsLabel(importer.apply.data.pausedTargets)}`
                : null}
              . Os completos já aparecem para os revendedores; os com pendência ficam como rascunho.
            </AlertDescription>
          </Alert>
        ) : null}
        <CsvPreview importer={importer} />
      </div>
    </AdminPanel>
  );
}
