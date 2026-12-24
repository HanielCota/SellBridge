import { salePlace } from "@/features/orders/order-next-step";

const NAME_LIST = new Intl.ListFormat("pt-BR", { style: "long", type: "conjunction" });

/** What cancelling a sale typed by hand does, said before the click. */
export function typedSaleConsequences(input: {
  readonly marketplace: string;
  /** The suppliers still holding a parcel of this sale. */
  readonly supplierNames: readonly string[];
}): string[] {
  const parcel =
    input.supplierNames.length === 0
      ? []
      : [
          `O envio sai da fila de ${NAME_LIST.format(input.supplierNames)}, com o aviso para não enviar.`,
        ];
  return [
    ...parcel,
    "A venda sai do seu faturamento e os produtos voltam ao estoque.",
    `Nada muda${salePlace(input.marketplace)}: a venda de lá continua como está.`,
    "Não dá para reabrir. Se precisar, registre de novo com o mesmo número.",
  ];
}
