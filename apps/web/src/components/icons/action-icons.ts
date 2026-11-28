import {
  AlertCircleIcon,
  ArrowLeft01Icon,
  ArrowRight01Icon,
  ArrowRight02Icon,
  ArrowTurnBackwardIcon,
  ArrowUpRight01Icon,
  Briefcase01Icon,
  BubbleChatIcon,
  Bug01Icon,
  Calendar03Icon,
  Cancel01Icon,
  CancelCircleIcon,
  ChartColumnIcon,
  ChartLineData02Icon,
  CheckmarkBadge01Icon,
  Clock01Icon,
  Comment01Icon,
  CreditCardIcon,
  CubeIcon,
  DashboardSpeed01Icon,
  DashboardSquare01Icon,
  Delete02Icon,
  DeliveryTruck01Icon,
  Download04Icon,
  Factory01Icon,
  FileDownloadIcon,
  FileUploadIcon,
  HeadsetIcon,
  Home01Icon,
  IdCardLanyardIcon,
  Invoice01Icon,
  Link04Icon,
  Mail01Icon,
  Megaphone02Icon,
  Menu01Icon,
  MessageQuestionIcon,
  MinusSignIcon,
  MoneyReceive02Icon,
  Notification03Icon,
  NotificationSnooze01Icon,
  PackageIcon,
  PaintBoardIcon,
  Plug02Icon,
  PlugSocketIcon,
  PlusSignIcon,
  Presentation01Icon,
  PrinterIcon,
  Search01Icon,
  SentIcon,
  Settings02Icon,
  ShoppingBag02Icon,
  SourceCodeIcon,
  StarHalfIcon,
  StarIcon,
  Store01Icon,
  Tag01Icon,
  TaskDaily01Icon,
  Tick02Icon,
  TimeQuarterPassIcon,
  Unlink01Icon,
  UserAdd01Icon,
  UserCheck01Icon,
  UserCircleIcon,
  UserGroupIcon,
  UserRemove01Icon,
  Wallet01Icon,
  WarehouseIcon,
  WorkHistoryIcon,
} from "@hugeicons/core-free-icons";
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
    icon: DashboardSquare01Icon,
    hint: "Resumo das suas vendas, do lucro e do que precisa de atenção",
  },
  catalog: {
    icon: PackageIcon,
    hint: "Escolha produtos dos fornecedores para vender nas suas lojas",
  },
  listings: { icon: Megaphone02Icon, hint: "Acompanhe os produtos publicados nas suas lojas" },
  orders: {
    icon: ShoppingBag02Icon,
    hint: "Veja os pedidos dos compradores e acompanhe os envios",
  },
  buyerQuestions: {
    icon: MessageQuestionIcon,
    hint: "Responda o que os compradores perguntam nos seus anúncios",
  },
  stores: { icon: Store01Icon, hint: "Conecte e acompanhe suas lojas do Mercado Livre" },
  financials: { icon: Wallet01Icon, hint: "Veja receita, custos, lucro e repasses" },
  support: {
    icon: HeadsetIcon,
    hint: "Fale com a equipe do SellBridge ou acompanhe seus chamados",
  },
  search: { icon: Search01Icon, hint: "Buscar pedidos, produtos e lojas" },
  notifications: {
    icon: Notification03Icon,
    hint: "Veja os avisos sobre seus pedidos, lojas e publicações",
  },
  menu: { icon: Menu01Icon, hint: "Abrir as seções do SellBridge" },
  /** Opens the full view of a summary card; the destination goes in each call site's hint. */
  seeAll: { icon: ArrowUpRight01Icon },
  chartKind: { icon: ChartColumnIcon, hint: "Escolha outro jeito de ver o gráfico" },
  /** "Exportar" builds a file from the data; "Baixar" (a ready file) gets another icon. */
  exportReport: { icon: FileDownloadIcon, hint: "Exportar os pedidos do período em uma planilha" },
  customPeriod: { icon: Calendar03Icon, hint: "Escolher as datas do período" },
  supportChat: { icon: BubbleChatIcon, hint: "Abrir um chamado com a equipe do SellBridge" },
  /** Putting products on sale in a store: one icon for one product or many. */
  publish: { icon: SentIcon, hint: "Colocar à venda nas suas lojas" },
  suppliers: { icon: Factory01Icon, hint: "Ver os fornecedores e os produtos de cada um" },
  clearSelection: { icon: Cancel01Icon, hint: "Desmarcar todos" },
  decrease: { icon: MinusSignIcon, hint: "Diminuir o valor" },
  increase: { icon: PlusSignIcon, hint: "Aumentar o valor" },
  previous: { icon: ArrowLeft01Icon, hint: "Ver o anterior" },
  next: { icon: ArrowRight01Icon, hint: "Ver o próximo" },
  supplierShips: {
    icon: DeliveryTruck01Icon,
    hint: "O fornecedor despacha o pedido direto para o comprador",
  },
  /** Marks a deadline already missed, so lateness never depends on the amber color alone. */
  overdue: { icon: TimeQuarterPassIcon },
  openOrder: {
    icon: ArrowRight02Icon,
    hint: "Encaminhar ao fornecedor, imprimir etiquetas e acompanhar o envio",
  },
  printLabel: { icon: Tag01Icon, hint: "Imprime a etiqueta que identifica o volume do pedido" },
  printOrder: {
    icon: PrinterIcon,
    hint: "Imprime a lista do que o fornecedor deve separar e enviar",
  },
  supplierLink: {
    icon: Link04Icon,
    hint: "Cria um novo link para o fornecedor ver e atualizar este envio",
  },
  revokeLink: { icon: Unlink01Icon, hint: "O link atual do fornecedor deixa de funcionar" },
  occurrence: {
    icon: AlertCircleIcon,
    hint: "Anota um problema ou observação no histórico do envio",
  },
  cancelShipment: {
    icon: CancelCircleIcon,
    hint: "Cancela o envio com este fornecedor; não dá para desfazer",
  },
  /** Records the next step of a shipment; each step has its own legend in shipment-hints. */
  advanceStep: { icon: Tick02Icon, hint: "Registra a próxima etapa do envio" },
  /** Stops syncing a store; never the sign-out icon, which leaves the account. */
  disconnectStore: {
    icon: Plug02Icon,
    hint: "Para de atualizar estoque e preço desta loja; os anúncios continuam no marketplace",
  },
  /** The supplier's tabs: orders and products share the reseller's icons (same function). */
  supplierHome: {
    icon: Home01Icon,
    hint: "O que precisa de você hoje: pedidos para aceitar e despachar",
  },
  supplierOrders: { icon: ShoppingBag02Icon, hint: "Todos os pedidos dos revendedores, por etapa" },
  supplierSales: {
    icon: ChartLineData02Icon,
    hint: "O que vendeu no mês, por dia e por marketplace",
  },
  supplierReceiving: {
    icon: MoneyReceive02Icon,
    hint: "Abra sua conta Asaas para receber dos revendedores",
  },
  supplierStatement: {
    icon: Invoice01Icon,
    hint: "Cada pedido pago, as taxas e o dia em que o dinheiro libera",
  },
  supplierProducts: { icon: PackageIcon, hint: "Seus produtos, estoque e o que está à venda" },
  importProducts: { icon: FileUploadIcon, hint: "Cadastrar ou atualizar produtos por planilha" },
  performance: {
    icon: DashboardSpeed01Icon,
    hint: "Prazos, cancelamentos e notas que os revendedores veem",
  },
  brand: { icon: PaintBoardIcon, hint: "Logo e cores que aparecem para os revendedores" },
  storeMessages: { icon: Comment01Icon, hint: "Conversas com as lojas que vendem seus produtos" },
  /** Time left before a deadline; once it passes, `overdue` takes over. */
  deadline: { icon: Clock01Icon },
  createProduct: { icon: PlusSignIcon, hint: "Cadastrar um produto novo, passo a passo" },
  /** Sends the photo straight to the cover spot: a star, not an arrow that reads as "move up one". */
  setCover: { icon: StarIcon, hint: "Usar esta imagem como capa do anúncio" },
  removeImage: { icon: Delete02Icon, hint: "Remover esta imagem do produto" },
  /** Saves a file the page made (model, guide, failed rows); exporting a report is `exportReport`. */
  downloadFile: { icon: Download04Icon },
  /** The team's tabs in admin mode; Fornecedores keeps the reseller's factory (same function). */
  clients: {
    icon: UserGroupIcon,
    hint: "Revendedores e fornecedores; quem precisa de ajuda aparece primeiro",
  },
  adminSuppliers: {
    icon: Factory01Icon,
    hint: "Cadastro dos fornecedores e a fila de produtos para analisar",
  },
  tickets: { icon: Comment01Icon, hint: "Conversas de suporte abertas pelos clientes" },
  developerKeys: { icon: SourceCodeIcon, hint: "Gerencie as chaves da API de desenvolvedor" },
  staff: {
    icon: IdCardLanyardIcon,
    hint: "Quem trabalha na administração e o que cada um pode fazer",
  },
  /** Every product on the platform; the reseller's catalog keeps the package. */
  adminProducts: {
    icon: CubeIcon,
    hint: "Estoque dos revendedores e produtos dos fornecedores, com histórico",
  },
  /** Moderating reviews; the half star never reads as `setCover`'s full star. */
  reviewModeration: {
    icon: StarHalfIcon,
    hint: "O que os revendedores escreveram sobre os fornecedores",
  },
  /** Menu items that only had a place in the account menu or inside another page. */
  integrations: {
    icon: PlugSocketIcon,
    hint: "Conectar e reconectar suas contas dos marketplaces",
  },
  billing: { icon: CreditCardIcon, hint: "Seu plano, a cobrança e o histórico de pagamentos" },
  profilePage: { icon: UserCircleIcon, hint: "Seus dados, sua senha e os aparelhos conectados" },
  goldenRules: {
    icon: CheckmarkBadge01Icon,
    hint: "As 5 regras que mantêm a conta do fornecedor em dia",
  },
  supportMetrics: {
    icon: Presentation01Icon,
    hint: "Tempo de resposta e chamados resolvidos por pessoa da equipe",
  },
  productReview: { icon: TaskDaily01Icon, hint: "Produtos dos fornecedores esperando análise" },
  audit: { icon: WorkHistoryIcon, hint: "Quem fez o quê na administração, e quando" },
  problems: { icon: Bug01Icon, hint: "Erros que o sistema registrou, para a equipe corrigir" },
  platformSettings: {
    icon: Settings02Icon,
    hint: "A taxa do SellBridge nos pagamentos aos fornecedores",
  },
  /** The folded profile tabs in admin mode; the label already names the profile. */
  resellerTabs: { icon: Briefcase01Icon },
  supplierTabs: { icon: WarehouseIcon },
  /** The team's queue of customer issues (Clientes > Pendências). Snoozing is not `overdue`'s clock. */
  assignIssue: {
    icon: UserCheck01Icon,
    hint: "A pendência fica com você e sai da fila dos colegas",
  },
  releaseIssue: { icon: UserRemove01Icon, hint: "Devolve a pendência para a fila da equipe" },
  snoozeIssue: {
    icon: NotificationSnooze01Icon,
    hint: "Adiar por alguns dias, quando depende do cliente",
  },
  unsnoozeIssue: {
    icon: ArrowTurnBackwardIcon,
    hint: "Traz a pendência de volta para a fila agora",
  },
  inviteMember: {
    icon: UserAdd01Icon,
    hint: "Mandar um convite por e-mail para alguém entrar na equipe",
  },
  /** An e-mail goes out again; the paper plane is `publish`. */
  resendInvite: { icon: Mail01Icon, hint: "Manda o e-mail do convite de novo" },
} as const satisfies Record<string, ActionIcon>;

export type ActionIconName = keyof typeof ACTION_ICONS;

/** Legends for terms a reseller may not know, in the GLOSSARIO-UX.md voice. */
export const TERM_HINTS = {
  averageTicket: "Valor médio de cada pedido no período",
  supplierReceivable:
    "Seu preço vezes as peças vendidas, antes dos 4% do SellBridge e da tarifa do Asaas",
  supplierAverageOrder: "Valor vendido, em média, por pedido no período",
  published: "Este produto já está à venda em uma das suas lojas",
  scoreLevel: "Nota de 0 a 100, pelas avaliações de quem já vendeu os produtos",
  highlightedSupplier: "Nota 90 ou mais, média de 4,7 estrelas ou mais e pelo menos 30 pedidos",
  newSupplier: "Tem menos de 10 avaliações; a nota aparece depois",
  unitsSold: "Pedidos deste anúncio nos últimos 30 dias",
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
  overdueDeadline: "O prazo já passou; avance a etapa ou registre uma ocorrência",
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
  pending: "O comprador ainda não pagou; não encaminhe ainda",
  paid: "O comprador pagou; o pedido pode ir para o fornecedor",
  shipped: "O fornecedor despachou; o pedido está a caminho",
  delivered: "O comprador recebeu o pedido",
  cancelled: "O pedido foi cancelado e não será enviado",
  returned: "O comprador devolveu o pedido",
};

/** What each late warning asks of the reseller, keyed like `SHIPMENT_DELAY_LABELS`. */
export const SHIPMENT_DELAY_HINTS: Readonly<Record<string, string>> = {
  accept_overdue: "O fornecedor não aceitou o pedido no prazo",
  dispatch_overdue: "O fornecedor não despachou o pedido no prazo",
  delivery_overdue: "A entrega passou da data prevista",
  awaiting_confirmation: "O pedido parece entregue; confirme a entrega",
};
/** What the supplier's next-step button does, keyed by the status it leads to. */
export const SUPPLIER_NEXT_STEP_HINTS: Readonly<Record<string, string>> = {
  accepted: "Confirma que você vai atender este pedido",
  picking: "Marca que você começou a separar o pedido",
  ready: "Marca que o pedido está embalado e pronto para despachar",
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
  selectForBulk: "Marque para publicar vários produtos de uma vez",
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
  "/admin/envios": "orders",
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
  "/desenvolvedor": "developerKeys",
};
