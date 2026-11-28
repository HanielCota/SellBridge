import {
  AltArrowDownIcon,
  AltArrowRightIcon,
  Buildings2Icon,
  CardIcon,
  CartLarge2Icon,
  Chart2Icon,
  CloseCircleIcon,
  CodeIcon,
  DangerCircleIcon,
  DeliveryIcon,
  DocumentTextIcon,
  HamburgerMenuIcon,
  HeadphonesRoundIcon,
  HomeSmileIcon,
  LayersIcon,
  LinkMinimalisticIcon,
  Logout2Icon,
  MoonIcon,
  PaletteIcon,
  SettingsIcon,
  ShieldCheckIcon,
  ShopIcon,
  StarIcon,
  SunIcon,
  TagPriceIcon,
  TicketIcon,
  UserCircleIcon,
  UserIdIcon,
  UsersGroupRoundedIcon,
  Wallet2Icon,
} from "@/components/icons/solar";
import { Icon, type IconData } from "@/components/icons/icon";
import { cn } from "@/lib/utils";

/** The sidebar and account menu glyphs, by a short local name. */
const NAV_GLYPHS = {
  home: HomeSmileIcon,
  box: LayersIcon,
  store: ShopIcon,
  factory: Buildings2Icon,
  announcements: TagPriceIcon,
  bag: CartLarge2Icon,
  wallet: Wallet2Icon,
  card: CardIcon,
  link: LinkMinimalisticIcon,
  support: HeadphonesRoundIcon,
  shield: ShieldCheckIcon,
  chevron: AltArrowRightIcon,
  down: AltArrowDownIcon,
  people: UsersGroupRoundedIcon,
  star: StarIcon,
  chart: Chart2Icon,
  list: DocumentTextIcon,
  menu: HamburgerMenuIcon,
  close: CloseCircleIcon,
  ticket: TicketIcon,
  profile: UserCircleIcon,
  id: UserIdIcon,
  theme: PaletteIcon,
  moon: MoonIcon,
  sun: SunIcon,
  exit: Logout2Icon,
  truck: DeliveryIcon,
  alert: DangerCircleIcon,
  settings: SettingsIcon,
  code: CodeIcon,
} as const satisfies Record<string, IconData>;

export type NavGlyphName = keyof typeof NAV_GLYPHS;

export function NavGlyph({ name, className }: { name: NavGlyphName; className?: string }) {
  return (
    <Icon icon={NAV_GLYPHS[name]} aria-hidden="true" className={cn("size-5 shrink-0", className)} />
  );
}
