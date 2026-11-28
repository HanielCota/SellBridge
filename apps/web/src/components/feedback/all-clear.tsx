import { ChecklistDoneIcon } from "@/components/reports/attention-icons";
import { cn } from "@/lib/utils";

interface AllClearProps {
  title: string;
  description: string;
  /** `row` sits in a list beside other rows; `centered` fills a card of its own. */
  layout: "row" | "centered";
  className?: string;
}

const LAYOUT = {
  row: {
    container: "flex items-center gap-3 px-2 py-2.5",
    icon: "size-6 shrink-0",
    text: "text-footnote",
    title: "text-sm",
  },
  centered: {
    container: "flex flex-1 flex-col items-center justify-center gap-3 py-6 text-center",
    icon: "size-8",
    text: "max-w-72 text-sm",
    title: "text-subhead",
  },
} as const;

/**
 * Nothing left to do. The green mark stands alone, with no tinted disc behind it: the color is the
 * message, the same as the success screens of the catalog import and Bling.
 */
export function AllClear({ title, description, layout, className }: AllClearProps) {
  const classes = LAYOUT[layout];
  return (
    <div className={cn(classes.container, className)}>
      <ChecklistDoneIcon className={cn(classes.icon, "text-emerald-600 dark:text-emerald-400")} />
      <p className={cn(classes.text, "text-muted-foreground")}>
        <span className={cn("block font-medium text-foreground", classes.title)}>{title}</span>
        {description}
      </p>
    </div>
  );
}
