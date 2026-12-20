import {
  AddIcon,
  AlarmIcon,
  AltArrowLeftIcon,
  AltArrowRightIcon,
  ArrowRightIcon,
  ArrowRightUpIcon,
  BellBingIcon,
  BellOffIcon,
  BillIcon,
  BillListIcon,
  BoxIcon,
  BugIcon,
  Buildings2Icon,
  CalendarIcon,
  CartLarge2Icon,
  CaseIcon,
  Chart2Icon,
  ChatLineIcon,
  ChatRoundDotsIcon,
  ChatSquareQuestionMarkIcon,
  CheckIcon,
  ChecklistIcon,
  ClipboardListIcon,
  ClockCircleIcon,
  CloseCircleIcon,
  CloseIcon,
  CodeIcon,
  DangerCircleIcon,
  DeliveryIcon,
  DownloadMinimalisticIcon,
  FileDownloadIcon,
  FileSendIcon,
  GarageIcon,
  GraphNewUpIcon,
  HamburgerMenuIcon,
  HandMoneyIcon,
  HeadphonesRoundSoundIcon,
  HistoryIcon,
  Home2Icon,
  HomeSmileIcon,
  LayersIcon,
  LetterIcon,
  LinkBrokenIcon,
  LinkBrokenMinimalisticIcon,
  LinkIcon,
  MagniferIcon,
  MinusIcon,
  PaletteIcon,
  PlainIcon,
  PlugIcon,
  PresentationGraphIcon,
  PrinterIcon,
  SettingsIcon,
  ShieldUserIcon,
  ShopIcon,
  SpeedometerMiddleIcon,
  StarIcon,
  StarsIcon,
  TagIcon,
  TagPriceIcon,
  TrashBinTrashIcon,
  UndoLeftIcon,
  UserCheckIcon,
  UserCircleIcon,
  UserMinusIcon,
  UserPlusIcon,
  UsersGroupRoundedIcon,
  VerifiedCheckIcon,
  Wallet2Icon,
} from "@/components/icons/solar";
import { type IconData } from "@/components/icons/icon";
import type { StaffRole } from "@sellbridge/shared/staff-access";

/**
 * One icon per FUNCTION, shared by every area (docs/PLANO-UX-ICONES.md): the same function always
 * gets the same icon and tooltip, and two functions never share an icon. Icons are imported one by
 * one so the bundle only carries the ones listed here. Texts follow docs/GLOSSARIO-UX.md.
 */
export interface ActionIcon {
  readonly icon: IconData;
  /** Tooltip text; absent where the visible label already says everything. */
  readonly hint?: string;
}

export const ACTION_ICONS = {
  overview: {
    icon: HomeSmileIcon,
    hint: "Resumo das suas vendas, do lucro e do que precisa de atenção",
  },
  catalog: {
    icon: LayersIcon,
    hint: "Escolha produtos dos fornecedores para vender nas suas lojas",
  },
  listings: { icon: TagPriceIcon, hint: "Acompanhe os produtos publicados nas suas lojas" },
  orders: {
    icon: CartLarge2Icon,
    hint: "Veja os pedidos dos compradores e acompanhe os envios",
  },
  buyerQuestions: {
    icon: ChatSquareQuestionMarkIcon,
    hint: "Responda o que os compradores perguntam nos seus anúncios",
  },
  stores: { icon: ShopIcon, hint: "Conecte e acompanhe suas lojas do Mercado Livre" },
  financials: { icon: Wallet2Icon, hint: "Veja receita, custos, lucro e repasses" },
  support: {
    icon: HeadphonesRoundSoundIcon,
    hint: "Fale com a equipe do SellBridge ou acompanhe seus chamados",
  },
  search: { icon: MagniferIcon, hint: "Buscar pedidos, produtos e lojas" },
  notifications: {
    icon: BellBingIcon,
    hint: "Veja os avisos sobre seus pedidos, lojas e publicações",
  },
  menu: { icon: HamburgerMenuIcon, hint: "Abrir as seções do SellBridge" },
  /** Opens the full view of a summary card; the destination goes in each call site's hint. */
  seeAll: { icon: ArrowRightUpIcon },
  chartKind: { icon: Chart2Icon, hint: "Escolha outro jeito de ver o gráfico" },
  /** "Exportar" builds a file from the data; "Baixar" (a ready file) gets another icon. */
  exportReport: { icon: FileDownloadIcon, hint: "Exportar os pedidos do período em uma planilha" },
  customPeriod: { icon: CalendarIcon, hint: "Escolher as datas do período" },
  supportChat: { icon: ChatRoundDotsIcon, hint: "Abrir um chamado com a equipe do SellBridge" },
  /** Putting products on sale in a store: one icon for one product or many. */
  publish: { icon: PlainIcon, hint: "Colocar à venda nas suas lojas" },
  suppliers: { icon: Buildings2Icon, hint: "Ver os fornecedores e os produtos de cada um" },
  clearSelection: { icon: CloseIcon, hint: "Desmarcar todos" },
  decrease: { icon: MinusIcon, hint: "Diminuir o valor" },
  increase: { icon: AddIcon, hint: "Aumentar o valor" },
  previous: { icon: AltArrowLeftIcon, hint: "Ver o anterior" },
  next: { icon: AltArrowRightIcon, hint: "Ver o próximo" },
  supplierShips: {
    icon: DeliveryIcon,
    hint: "O fornecedor despacha o pedido direto para o comprador",
  },
  staffShipments: {
    icon: DeliveryIcon,
    hint: "Acompanhe os envios atrasados ou com problema de todas as contas",
  },
  /** Marks a deadline already missed, so lateness never depends on the amber color alone. */
  overdue: { icon: AlarmIcon },
  openOrder: {
    icon: ArrowRightIcon,
    hint: "Encaminhar ao fornecedor, imprimir etiquetas e acompanhar o envio",
  },
  printLabel: { icon: TagIcon, hint: "Imprime a etiqueta que identifica o volume do pedido" },
  printOrder: {
    icon: PrinterIcon,
    hint: "Imprime a lista do que o fornecedor deve separar e enviar",
  },
  supplierLink: {
    icon: LinkIcon,
    hint: "Cria um novo link para o fornecedor ver e atualizar este envio",
  },
  revokeLink: { icon: LinkBrokenIcon, hint: "O link atual do fornecedor deixa de funcionar" },
  occurrence: {
    icon: DangerCircleIcon,
    hint: "Anota um problema ou observação no histórico do envio",
  },
  cancelShipment: {
    icon: CloseCircleIcon,
    hint: "Cancela o envio com este fornecedor; não dá para desfazer",
  },
  /** Records the next step of a shipment; each step has its own legend in shipment-hints. */
  advanceStep: { icon: CheckIcon, hint: "Registra a próxima etapa do envio" },
  /** Stops syncing a store; never the sign-out icon, which leaves the account. */
  disconnectStore: {
    icon: LinkBrokenMinimalisticIcon,
    hint: "Para de atualizar estoque e preço desta loja; os anúncios continuam no marketplace",
  },
  /** The supplier's tabs: orders and products share the reseller's icons (same function). */
  supplierHome: {
    icon: Home2Icon,
    hint: "O que precisa de você hoje: pedidos para aceitar e despachar",
  },
  supplierOrders: {
    icon: CartLarge2Icon,
    hint: "Todos os pedidos dos revendedores, por etapa",
  },
  supplierSales: {
    icon: GraphNewUpIcon,
    hint: "O que vendeu no mês, por dia e por marketplace",
  },
  supplierReceiving: {
    icon: HandMoneyIcon,
    hint: "Abra sua conta Asaas para receber dos revendedores",
  },
  supplierStatement: {
    icon: BillIcon,
    hint: "Cada pedido pago, as taxas e o dia em que o dinheiro libera",
  },
  supplierProducts: { icon: LayersIcon, hint: "Seus produtos, estoque e o que está à venda" },
  importProducts: { icon: FileSendIcon, hint: "Cadastrar ou atualizar produtos por planilha" },
  performance: {
    icon: SpeedometerMiddleIcon,
    hint: "Prazos, cancelamentos e notas que os revendedores veem",
  },
  brand: { icon: PaletteIcon, hint: "Logo e cores que aparecem para os revendedores" },
  storeMessages: {
    icon: ChatLineIcon,
    hint: "Conversas com as lojas que vendem seus produtos",
  },
  /** Time left before a deadline; once it passes, `overdue` takes over. */
  deadline: { icon: ClockCircleIcon },
  createProduct: { icon: AddIcon, hint: "Cadastrar um produto novo, passo a passo" },
  /** Sends the photo straight to the cover spot: a star, not an arrow that reads as "move up one". */
  setCover: { icon: StarIcon, hint: "Usar esta imagem como capa do anúncio" },
  removeImage: { icon: TrashBinTrashIcon, hint: "Remover esta imagem do produto" },
  /** Saves a file the page made (model, guide, failed rows); exporting a report is `exportReport`. */
  downloadFile: { icon: DownloadMinimalisticIcon },
  /** The team's tabs in admin mode; Fornecedores keeps the reseller's factory (same function). */
  clients: {
    icon: UsersGroupRoundedIcon,
    hint: "Revendedores e fornecedores; quem precisa de ajuda aparece primeiro",
  },
  adminSuppliers: {
    icon: Buildings2Icon,
    hint: "Cadastro dos fornecedores e a fila de produtos para analisar",
  },
  tickets: { icon: ChatLineIcon, hint: "Conversas de suporte abertas pelos clientes" },
  developerKeys: { icon: CodeIcon, hint: "Gerencie as chaves da API de desenvolvedor" },
  staff: {
    icon: ShieldUserIcon,
    hint: "Quem trabalha na administração e o que cada um pode fazer",
  },
  /** Every product on the platform; the reseller's catalog keeps the package. */
  adminProducts: {
    icon: BoxIcon,
    hint: "Estoque dos revendedores e produtos dos fornecedores, com histórico",
  },
  /** Moderating reviews; the half star never reads as `setCover`'s full star. */
  reviewModeration: {
    icon: StarIcon,
    hint: "O que os revendedores escreveram sobre os fornecedores",
  },
  /** Menu items that only had a place in the account menu or inside another page. */
  integrations: {
    icon: PlugIcon,
    hint: "Conectar e reconectar suas contas dos marketplaces",
  },
  billing: { icon: BillListIcon, hint: "Seu plano, a cobrança e o histórico de pagamentos" },
  profilePage: { icon: UserCircleIcon, hint: "Seus dados, sua senha e os aparelhos conectados" },
  goldenRules: {
    icon: VerifiedCheckIcon,
    hint: "As 5 regras que mantêm a conta do fornecedor em dia",
  },
  supportMetrics: {
    icon: PresentationGraphIcon,
    hint: "Tempo de resposta e chamados resolvidos por pessoa da equipe",
  },
  productReview: { icon: ClipboardListIcon, hint: "Produtos dos fornecedores esperando análise" },
  audit: { icon: HistoryIcon, hint: "Quem fez o quê na administração, e quando" },
  problems: { icon: BugIcon, hint: "Erros que o sistema registrou, para a equipe corrigir" },
  platformSettings: {
    icon: SettingsIcon,
    hint: "A taxa do SellBridge nos pagamentos aos fornecedores",
  },
  aiAssistantsConnector: {
    icon: StarsIcon,
    hint: "Chaves para o assistente de IA da equipe ler os problemas e os números do SellBridge",
  },
  aiCosts: {
    icon: HandMoneyIcon,
    hint: "Quanto as descrições e fotos feitas com IA custaram, por revendedor",
  },
  news: { icon: StarsIcon, hint: "O que mudou no SellBridge, do mais novo para o mais antigo" },
  platformFeeCheck: {
    icon: ChecklistIcon,
    hint: "O que entrou dos planos e dos 4%, os assinantes e quem está perto de assinar",
  },
  /** The folded profile tabs in admin mode; the label already names the profile. */
  resellerTabs: { icon: CaseIcon },
  supplierTabs: { icon: GarageIcon },
  /** The team's queue of customer issues (Clientes > Pendências). Snoozing is not `overdue`'s clock. */
  assignIssue: {
    icon: UserCheckIcon,
    hint: "A pendência fica com você e sai da fila dos colegas",
  },
  releaseIssue: { icon: UserMinusIcon, hint: "Devolve a pendência para a fila da equipe" },
  snoozeIssue: {
    icon: BellOffIcon,
    hint: "Adiar por alguns dias, quando depende do cliente",
  },
  unsnoozeIssue: {
    icon: UndoLeftIcon,
    hint: "Traz a pendência de volta para a fila agora",
  },
  inviteMember: {
    icon: UserPlusIcon,
    hint: "Mandar um convite por e-mail para alguém entrar na equipe",
  },
  /** An e-mail goes out again; the paper plane is `publish`. */
  resendInvite: { icon: LetterIcon, hint: "Manda o e-mail do convite de novo" },
} as const satisfies Record<string, ActionIcon>;

export type ActionIconName = keyof typeof ACTION_ICONS;

/** Legends for terms a reseller may not know, in the GLOSSARIO-UX.md voice. */
export const TERM_HINTS = {
  averageTicket: "Valor médio de cada pedido no período",
  supplierReceivable: "Seu preço vezes as unidades vendidas, antes dos 4% do SellBridge",
  supplierAverageOrder: "Valor vendido, em média, por pedido no período",
  published: "Este produto já está à venda em uma das suas lojas",
  publishRefused: "O site de vendas recusou sua publicação. O motivo está em Publicações",
  scoreLevel: "Nota de 0 a 100, pelas avaliações de quem já vendeu os produtos",
  highlightedSupplier: "Nota 90 ou mais, média de 4,7 estrelas ou mais e pelo menos 30 pedidos",
  newSupplier: "Tem menos de 10 avaliações; a nota aparece depois",
  unitsSold: "Peças vendidas por este anúncio nos últimos 30 dias",
  healthyMargin: "Verde: sobra lucro; amarelo: lucro baixo; vermelho: prejuízo",
  marketplaceFee: "Média do que o Mercado Livre cobra por venda; muda conforme a categoria",
  characterLimit: "Limite de caracteres que o Mercado Livre aceita",
  suggestedPrice: "Preço que o fornecedor recomenda para este produto",
  reviewAspect: "Parte das avaliações que elogiou este ponto",
  metricGoal: "Acima da meta, a nota do fornecedor cai",
  lastSync: "Última vez que o SellBridge atualizou estoque e preço nesta loja",
  lastOrderPing: "Última vez que o marketplace avisou de um pedido novo",
  storeListings: "Quantos produtos estão publicados nesta loja",
  notASale: "Ainda não pago, cancelado ou devolvido: não conta na receita nem no lucro",
  orderStore: "Loja do revendedor onde o pedido foi feito",
  overdueDeadline: "O prazo já passou: poste hoje ou avise o revendedor pelo pedido",
  openDeadline: "Tempo que falta antes de o prazo vencer",
  rejectedProduct: "A equipe do SellBridge pediu ajustes; abra para ver o motivo",
  healthLevel: "Cor geral do seu desempenho; vermelho quando alguma métrica passou do limite",
  fees: "Taxas do marketplace sobre a venda, com o frete que você pagou ao Mercado Livre",
  completeness: "Quanto do cadastro está preenchido; produtos completos vendem mais",
  blockingPublish: "Faltam itens obrigatórios: o produto não pode ser publicado",
  canImprove: "Já pode ser publicado, mas fotos e detalhes extras ajudam a vender",
  pendingOnSale:
    "O produto continua à venda. Complete os dados que faltam para emitir a nota fiscal dele.",
  completeListing: "Cadastro completo: tem tudo o que o anúncio precisa",
  blockingIssues: "Sem estes itens o produto não pode ser publicado",
  improvementIssues: "Opcionais, mas deixam o anúncio mais completo e vendem mais",
  stepPending: "Itens desta etapa que impedem publicar",
  autosave: "Cada alteração é salva sozinha; não precisa de botão Salvar",
  productCode: "Código que você usa para identificar o produto no seu estoque",
  failedRows: "Linhas que não entram; veja o motivo na tabela abaixo",
  reviewKind: "Produto novo é a primeira análise; reenvio e alteração voltam depois de ajustes",
  ticketPriority: "Prazo para responder: urgente 2 h, alta 8 h, normal 24 h, baixa 48 h",
  ticketOverdue: "Passou do prazo de resposta da prioridade; responda primeiro",
  ticketDueIn: "Tempo que falta para responder dentro do prazo",
  ticketsWaiting: "Chamados abertos esperando a equipe responder agora",
  firstResponse: "Tempo médio até a primeira resposta da equipe, no período",
  supportRating: "Nota de 1 a 5 que o revendedor dá ao encerrar; — quando ninguém avaliou",
  agentOpen: "Chamados com esta pessoa que ainda esperam resposta",
  agentReplies: "Mensagens que a pessoa mandou aos revendedores no período",
  staffRole:
    "Atendente responde chamados; supervisor também distribui e vê métricas; administrador faz tudo",
  invitePending: "A pessoa ainda não criou a senha pelo e-mail do convite",
  accountHealth: "Só você vê: a cor sai dos prazos, cancelamentos e notas dos seus pedidos",
  publicScore: "O que os revendedores veem ao escolher fornecedor, pelas avaliações",
  brandDescription: "Aparece no seu perfil, na página que os revendedores abrem",
  customerScore: "De 0 a 100: quanto mais baixa, mais o cliente precisa de ajuda agora",
  onboardingSteps: "Passos já feitos dos 4 primeiros: dados, fornecedor, loja e publicação",
  acceptDeadline: "Contado a partir do encaminhamento; passar dele pesa no Desempenho",
  dispatchDeadline:
    "Também contado do encaminhamento, não do aceite; passar dele pesa no Desempenho",
} as const;

/** What each order state means for the reseller, keyed like `ORDER_STATUS_LABELS`. */
export const ORDER_STATUS_HINTS: Readonly<Record<string, string>> = {
  pending: "O comprador ainda não pagou. Espere o pagamento para enviar.",
  paid: "O comprador já pagou. Pode enviar ao fornecedor.",
  shipped: "O fornecedor já despachou. O pedido está a caminho.",
  delivered: "O comprador recebeu o pedido",
  cancelled: "O pedido foi cancelado e não será enviado",
  returned: "O comprador devolveu o pedido",
};

/** What each late warning asks of the reseller, keyed like `SHIPMENT_DELAY_LABELS`. */
export const SHIPMENT_DELAY_HINTS: Readonly<Record<string, string>> = {
  accept_overdue: "O fornecedor não aceitou o pedido no prazo",
  dispatch_overdue: "O fornecedor não despachou o pedido no prazo",
  delivery_overdue: "A entrega passou da data prevista",
  awaiting_confirmation: "Parece que o pedido chegou. Confirme a entrega.",
};
/** What the supplier's next-step button does, keyed by the status it leads to. */
export const SUPPLIER_NEXT_STEP_HINTS: Readonly<Record<string, string>> = {
  accepted: "Confirma que você vai atender este pedido",
  picking: "Marca que você começou a separar o pedido",
  ready: "Marca que o pedido está embalado e pronto para envio",
  shipped: "Abre o pedido para informar a transportadora e o rastreio",
};

/** What each team role does, keyed like `STAFF_ROLE_LABELS`; the invite dialog shows the same words. */
export const STAFF_ROLE_HINTS: Readonly<Record<StaffRole, string>> = {
  agent: "Responde e organiza chamados",
  supervisor: "Também distribui chamados para a equipe e vê as métricas do suporte",
  admin: "Faz tudo, inclusive cuidar das contas dos clientes e dos fornecedores",
};

/** Legends for controls whose name alone does not say what happens. */
export const CONTROL_HINTS = {
  selectListings: "Marque para pausar ou reativar vários anúncios de uma vez",
  inStockOnly: "Mostra só produtos que o fornecedor tem em estoque",
  hidePublished: "Esconde os produtos que você já publicou",
  sellSupplier: "Conectar uma loja para vender os produtos deste fornecedor",
  listingActions: "Editar preço, pausar e outras ações deste anúncio",
  publishFromCatalog: "Escolher produtos no Catálogo para colocar à venda",
  orderStage: "Mostrar só os pedidos que estão numa etapa do envio",
  batchAccept: "Marque para aceitar ou imprimir as etiquetas de vários pedidos de uma vez",
  viewOrder: "Ver os dados, o histórico e os documentos do pedido",
  rateSupplier: "Dar uma nota ao fornecedor por este pedido; ajuda outros revendedores",
  editReview: "Mudar a nota ou o comentário que você deu",
  storeActions: "Ver a saúde da loja, publicar, trocar fornecedor ou desconectar",
  fixProduct: "Abre o cadastro direto no que precisa corrigir",
  editProduct: "Abre o cadastro do produto",
  submitBlocked: "Corrija os itens em “Impede publicar” antes de publicar",
  downloadTemplate: "Planilha vazia com as colunas certas, pronta para preencher",
  downloadGuide: "Lista do que cada coluna aceita, com exemplos",
  downloadErrors: "Só as linhas com erro, para corrigir e enviar de novo",
  importNeedsChoice: "Marque a caixa acima para importar só as linhas válidas",
  customerQuickView: "Abre um resumo do cliente aqui mesmo, sem sair da lista",
  customerActions: "Entrar como cliente, abrir a ficha, ver chamados, senha ou bloqueio",
  approveProduct: "O produto entra no catálogo e os revendedores já podem vendê-lo",
  rejectProduct: "Devolve ao fornecedor com os motivos; ele corrige e envia de novo",
  createSupplier: "Cadastrar um fornecedor novo",
  deactivateSupplier: "Tira os produtos do catálogo e pausa os anúncios; os pedidos continuam",
  deactivateProduct: "Tira o produto do catálogo e pausa os anúncios dos revendedores",
} as const;

/**
 * The function behind each top-nav tab, by its route. Tabs of areas not yet reviewed stay out and
 * keep rendering as text only.
 */
export const NAV_TAB_ICONS: Readonly<Record<string, ActionIconName>> = {
  "/dashboard": "overview",
  "/fornecedores": "suppliers",
  "/catalogo": "catalog",
  "/publicacoes": "listings",
  "/pedidos": "orders",
  "/perguntas": "buyerQuestions",
  "/lojas": "stores",
  "/financeiro": "financials",
  "/suporte": "support",
  "/suporte/revendedores": "storeMessages",
  "/fornecedor/painel": "supplierHome",
  "/fornecedor/painel/pedidos": "supplierOrders",
  "/fornecedor/painel/vendas": "supplierSales",
  "/fornecedor/painel/recebimentos": "supplierReceiving",
  "/fornecedor/painel/extrato": "supplierStatement",
  "/fornecedor/painel/produtos": "supplierProducts",
  "/fornecedor/painel/importar": "importProducts",
  "/fornecedor/painel/desempenho": "performance",
  "/fornecedor/painel/marca": "brand",
  "/admin/products": "adminProducts",
  "/admin/clientes": "clients",
  "/admin/fornecedores": "adminSuppliers",
  "/admin/avaliacoes": "reviewModeration",
  "/admin/envios": "staffShipments",
  "/admin/chamados": "tickets",
  "/admin/equipe": "staff",
  "/integracoes": "integrations",
  "/assinatura": "billing",
  "/perfil": "profilePage",
  "/fornecedor/painel/regras": "goldenRules",
  "/admin/chamados/metricas": "supportMetrics",
  "/admin/fornecedores/analise": "productReview",
  "/admin/auditoria": "audit",
  "/admin/problemas": "problems",
  "/admin/configuracoes": "platformSettings",
  "/admin/assistentes-ia": "aiAssistantsConnector",
  "/admin/conferencia-taxa": "platformFeeCheck",
  "/admin/custos-ia": "aiCosts",
  "/admin/novidades": "news",
  "/desenvolvedor": "developerKeys",
};
