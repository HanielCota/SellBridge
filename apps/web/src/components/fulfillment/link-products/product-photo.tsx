import { LayersIcon } from "@/components/icons/solar";
import { Icon } from "@/components/icons/icon";

export function ProductPhoto({
  imageUrl,
  size = "large",
}: {
  imageUrl: string | null;
  size?: "large" | "small";
}) {
  const box = size === "large" ? "size-12" : "size-10";
  if (imageUrl === null) {
    return (
      <div
        aria-hidden="true"
        className={`grid ${box} shrink-0 place-items-center rounded-lg bg-muted`}
      >
        <Icon icon={LayersIcon} className="size-5 text-muted-foreground" />
      </div>
    );
  }
  const pixels = size === "large" ? 48 : 40;
  return (
    <img
      src={imageUrl}
      alt=""
      width={pixels}
      height={pixels}
      loading="lazy"
      className={`${box} shrink-0 rounded-lg object-cover`}
    />
  );
}

export function stockLabel(stock: number): string {
  if (stock <= 0) {
    return "sem estoque";
  }
  return stock === 1 ? "1 em estoque" : `${stock} em estoque`;
}
