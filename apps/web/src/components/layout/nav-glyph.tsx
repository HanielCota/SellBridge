import {
  AlertCircleIcon,
  ArrowDown01Icon,
  ArrowRight01Icon,
  CancelCircleIcon,
  ChartColumnIcon,
  CreditCardIcon,
  DashboardSquare01Icon,
  DeliveryTruck01Icon,
  Factory01Icon,
  File01Icon,
  HeadphonesIcon,
  Link01Icon,
  Logout03Icon,
  Megaphone02Icon,
  Menu01Icon,
  Moon02Icon,
  PackageIcon,
  PaintBoardIcon,
  SecurityCheckIcon,
  Settings02Icon,
  ShoppingBag02Icon,
  SourceCodeIcon,
  StarIcon,
  Store01Icon,
  Sun03Icon,
  Ticket01Icon,
  UserAccountIcon,
  UserCircleIcon,
  UserGroupIcon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons";
import { Icon, type IconData } from "@/components/icons/icon";
import { cn } from "@/lib/utils";

/** The sidebar, rail and account menu glyphs, by a short local name. */
const NAV_GLYPHS = {
  home: DashboardSquare01Icon,
  box: PackageIcon,
  store: Store01Icon,
  factory: Factory01Icon,
  announcements: Megaphone02Icon,
  bag: ShoppingBag02Icon,
  wallet: Wallet01Icon,
  card: CreditCardIcon,
  link: Link01Icon,
  support: HeadphonesIcon,
  shield: SecurityCheckIcon,
  chevron: ArrowRight01Icon,
  down: ArrowDown01Icon,
  people: UserGroupIcon,
  star: StarIcon,
  chart: ChartColumnIcon,
  list: File01Icon,
  menu: Menu01Icon,
  close: CancelCircleIcon,
  ticket: Ticket01Icon,
  profile: UserCircleIcon,
  id: UserAccountIcon,
  theme: PaintBoardIcon,
  moon: Moon02Icon,
  sun: Sun03Icon,
  exit: Logout03Icon,
  truck: DeliveryTruck01Icon,
  alert: AlertCircleIcon,
  settings: Settings02Icon,
  code: SourceCodeIcon,
} as const satisfies Record<string, IconData>;

export type NavGlyphName = keyof typeof NAV_GLYPHS;

export function NavGlyph({ name, className }: { name: NavGlyphName; className?: string }) {
  return (
    <Icon icon={NAV_GLYPHS[name]} aria-hidden="true" className={cn("size-5 shrink-0", className)} />
  );
}
