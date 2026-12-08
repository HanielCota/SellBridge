import type { ShopeeCategoryOption } from "@sellbridge/marketplaces";
import { SHOPEE_CATEGORY_SEARCH_MAX_LENGTH } from "@sellbridge/shared/shopee-attributes";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { CheckCircleIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { SearchInput } from "@/components/data/search-input";
import { ErrorState } from "@/components/feedback/error-state";
import { Skeleton } from "@/components/ui/skeleton";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";

const SEARCH_DELAY_IN_MS = 300;
/** Shopee's category tree changes rarely; the server keeps it for an hour too. */
const RESULTS_STALE_TIME_IN_MS = 10 * 60 * 1000;

/** Where the categories are searched from: the refused card or the publish screen. */
export interface CategorySearch {
  /** Tells one place's results apart from another's in the cache. */
  readonly key: readonly unknown[];
  readonly find: (text: string) => Promise<ShopeeCategoryOption[]>;
}

/** "Roupas Femininas › Vestidos": where the category sits, without the category itself. */
function parentPath(option: ShopeeCategoryOption): string {
  return option.path.slice(0, -1).join(" › ");
}

/** The category's own name, the words the reseller looks for in the list. */
export function categoryName(option: ShopeeCategoryOption): string {
  return option.path.at(-1) ?? "";
}

function CategoryOption({
  name,
  option,
  checked,
  onChange,
}: {
  readonly name: string;
  readonly option: ShopeeCategoryOption;
  readonly checked: boolean;
  readonly onChange: (option: ShopeeCategoryOption) => void;
}) {
  const parents = parentPath(option);
  return (
    <label
      className={cn(
        "relative flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl bg-card px-3 py-2.5 transition-shadow duration-150 ease-out motion-reduce:transition-none",
        "has-[input:focus-visible]:ring-4 has-[input:focus-visible]:ring-ring/30",
        checked ? "ring-2 ring-brand-mark" : "ring-1 ring-border hover:ring-foreground/30",
      )}
    >
      <input
        type="radio"
        name={name}
        value={option.categoryId}
        checked={checked}
        onChange={() => onChange(option)}
        className="sr-only"
      />
      <span className="min-w-0 flex-1">
        {parents === "" ? null : (
          <span className="block text-xs text-muted-foreground">{parents}</span>
        )}
        <span className="block text-sm font-medium">{categoryName(option)}</span>
      </span>
      <Icon
        icon={CheckCircleIcon}
        aria-hidden="true"
        className={cn(
          "size-5 shrink-0 text-brand-text transition-[opacity,transform] duration-200 ease-out motion-reduce:transition-none",
          checked ? "scale-100 opacity-100" : "scale-75 opacity-0",
        )}
      />
    </label>
  );
}

function ResultsLoading() {
  return (
    <output className="grid gap-2" aria-busy="true" aria-label="Buscando categorias">
      <Skeleton className="h-14 w-full rounded-2xl" />
      <Skeleton className="h-14 w-full rounded-2xl" />
      <Skeleton className="h-14 w-full rounded-2xl" />
    </output>
  );
}

function NoResults({ text }: { readonly text: string }) {
  return (
    <p className="rounded-2xl bg-muted px-3 py-2 text-sm" aria-live="polite">
      Nenhuma categoria da Shopee com “{text}”. Tente uma palavra mais simples, como “vestido” ou
      “fone”.
    </p>
  );
}

function CategoryResults({
  text,
  search,
  value,
  onChange,
}: {
  readonly text: string;
  readonly search: CategorySearch;
  readonly value: ShopeeCategoryOption | null;
  readonly onChange: (option: ShopeeCategoryOption) => void;
}) {
  const name = useId();
  const query = useQuery({
    queryKey: ["shopee-categories", ...search.key, text],
    queryFn: () => search.find(text),
    staleTime: RESULTS_STALE_TIME_IN_MS,
    retry: false,
    enabled: text !== "",
    placeholderData: keepPreviousData,
  });
  if (text === "") {
    return null;
  }
  if (query.isError) {
    return (
      <ErrorState
        message={`Não deu para buscar as categorias da Shopee. ${errorMessage(query.error)}`}
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (query.data === undefined) {
    return <ResultsLoading />;
  }
  if (query.data.length === 0) {
    return <NoResults text={text} />;
  }
  return (
    <div
      role="radiogroup"
      aria-label="Categorias da Shopee"
      aria-busy={query.isFetching}
      className="grid max-h-80 gap-2 overflow-y-auto p-1"
    >
      {query.data.map((option) => (
        <CategoryOption
          key={option.categoryId}
          name={name}
          option={option}
          checked={option.categoryId === value?.categoryId}
          onChange={onChange}
        />
      ))}
    </div>
  );
}

/**
 * Finds a Shopee category by what the product is and picks it. The results are radio buttons,
 * so arrows and space work as in any choice list.
 */
export function ShopeeCategoryPicker({
  search,
  value,
  error,
  onChange,
}: {
  readonly search: CategorySearch;
  readonly value: ShopeeCategoryOption | null;
  /** Shown under the search when the reseller tried to go on without a category. */
  readonly error: string | null;
  readonly onChange: (option: ShopeeCategoryOption) => void;
}) {
  const [text, setText] = useState("");
  const searched = useDebouncedValue(text.trim(), SEARCH_DELAY_IN_MS);
  return (
    <div className="grid gap-3">
      <div className="grid gap-1.5">
        <p className="text-sm font-medium">Que produto é este?</p>
        <SearchInput
          label="Que produto é este? Busque a categoria da Shopee"
          placeholder="Ex.: vestido, fone de ouvido, luminária"
          maxLength={SHOPEE_CATEGORY_SEARCH_MAX_LENGTH}
          value={text}
          onValueChange={setText}
        />
        <p
          className={cn("text-xs", error === null ? "text-muted-foreground" : "text-destructive")}
          aria-live="polite"
        >
          {error ?? "Digite o tipo do produto e toque na categoria que combina com ele."}
        </p>
      </div>
      <CategoryResults text={searched} search={search} value={value} onChange={onChange} />
    </div>
  );
}
