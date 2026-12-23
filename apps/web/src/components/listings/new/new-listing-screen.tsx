import { ArrowLeftIcon, ShopIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { EmptyState } from "@/components/feedback/empty-state";
import { ErrorState } from "@/components/feedback/error-state";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { getNewListingData } from "@/features/listings/listings.functions";
import { newListingQueryOptions } from "@/features/listings/listings.queries";
import { errorMessage } from "@/lib/errors";
import { type PublishQueue } from "@/features/listings/use-publish-queue";
import { type NewListingData } from "@/features/listings/listing-form-schema";
import { type PublishStep } from "@/features/listings/publish-steps";
import { ListingForm } from "./listing-form";

/** "Produto 2 de 5" and the way past a product she does not want to publish. */
function QueueHeader({ queue }: { queue: PublishQueue }) {
  const { step } = queue;
  if (step === null) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm font-medium" aria-live="polite">
        Produto {step.position} de {step.total}
      </p>
      <Button type="button" variant="outline" size="sm" onClick={() => void queue.goNext()}>
        {step.nextProductId === null ? "Pular e terminar" : "Pular este"}
      </Button>
    </div>
  );
}

function ProductBackLink({
  product,
}: {
  product: Awaited<ReturnType<typeof getNewListingData>>["product"];
}) {
  return (
    <Button asChild variant="ghost" size="sm" className="-my-2 -ml-3 h-11 w-fit">
      {product.catalogKind === "seller" ? (
        // Own products left the seller menu in the MVP; their old listings still open here.
        <Link to="/catalogo">
          <Icon icon={ArrowLeftIcon} aria-hidden="true" />
          Catálogo
        </Link>
      ) : (
        <Link to="/fornecedores/$supplierId" params={{ supplierId: product.supplierId }}>
          <Icon icon={ArrowLeftIcon} aria-hidden="true" />
          {product.supplierName}
        </Link>
      )}
    </Button>
  );
}

export function NewListingScreen({
  productId,
  queue,
  step,
}: {
  productId: string;
  queue: PublishQueue;
  step: PublishStep;
}) {
  const query = useQuery(newListingQueryOptions(productId));

  if (query.isPending) {
    return (
      <output className="block space-y-4" aria-busy="true" aria-label="Carregando produto">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-96 rounded-3xl" />
      </output>
    );
  }
  // A refresh that fails later keeps what she typed, and "Pronto!", on screen.
  if (query.isLoadingError) {
    return <ErrorState message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  }

  const { product, stores, hasOtherStores, ownProductClosed } = query.data;
  if (ownProductClosed) {
    return (
      <>
        <PageHeader back={<ProductBackLink product={product} />} title="Nova publicação" />
        <OwnProductClosedState />
      </>
    );
  }
  if (stores.length > 0) {
    return (
      <ListingForm
        // The next product of a queue opens on a fresh form.
        key={product.id}
        product={product}
        stores={stores}
        queue={queue}
        step={step}
        header={
          <div className="space-y-3">
            <ProductBackLink product={product} />
            <QueueHeader queue={queue} />
          </div>
        }
      />
    );
  }
  return (
    <>
      <PageHeader back={<ProductBackLink product={product} />} title="Nova publicação" />
      <QueueHeader queue={queue} />
      <NoStoreForProduct product={product} hasOtherStores={hasOtherStores} />
    </>
  );
}

/** No store sells this product's supplier yet: the way to one, instead of the form. */
function NoStoreForProduct({
  product,
  hasOtherStores,
}: {
  product: NewListingData["product"];
  hasOtherStores: boolean;
}) {
  return (
    <EmptyState
      icon={ShopIcon}
      title={
        hasOtherStores
          ? `Nenhuma loja vende ${product.supplierName}`
          : "Conecte uma loja antes de publicar"
      }
      description={
        hasOtherStores
          ? "Adicione este fornecedor a uma das suas lojas, ou conecte uma loja nova para ele."
          : "Você ainda não tem lojas conectadas."
      }
      action={
        <Button asChild>
          <Link to="/lojas" search={{ fornecedor: product.supplierId }} hash="adicionar-loja">
            {hasOtherStores ? "Escolher a loja" : "Conectar loja"}
          </Link>
        </Button>
      }
    />
  );
}

/** MVP (2026-10-22): an own product opened by URL or an old link is refused before the form. */
function OwnProductClosedState() {
  return (
    <EmptyState
      icon={ShopIcon}
      title="Produtos próprios não podem mais ser publicados"
      description="Agora o SellBridge vende só produtos de fornecedor. Os anúncios que você já tem continuam no ar."
      action={
        <Button asChild>
          <Link to="/catalogo">Ir ao Catálogo</Link>
        </Button>
      }
    />
  );
}
