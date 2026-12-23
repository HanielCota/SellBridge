import type { FetchLike, ShopeeConfig } from "@sellbridge/marketplaces";
import { STAND_IN_PAGE, standInLabelPdf } from "./label-pdf.fixture";

/**
 * A stand-in for the Shopee Open Platform calls the web server makes for a label (order detail,
 * shipping parameters, ship order, shipping document), so the browser tests never reach Shopee.
 * Every order is ready to ship with a carrier pickup, except those starting with
 * `E2E_SHOPEE_INVOICE_PENDING_PREFIX`, which wait for the note until its XML is uploaded. The
 * shop's pickup addresses are its default one and the supplier's (`E2E_SHOPEE_SUPPLIER_ADDRESS`),
 * except for orders starting with
 * `E2E_SHOPEE_NO_PICKUP_PREFIX`, whose shop only has the default one. Orders starting with
 * `E2E_SHOPEE_DROPOFF_PREFIX` are taken to a drop-off point: no pickup to confirm. Every package
 * travels with `E2E_SHOPEE_CARRIER`. A drop-off order starting with
 * `E2E_SHOPEE_SLOW_DOCUMENT_PREFIX` has its label left processing until a new one is created.
 * Shapes follow the official
 * v2.logistics.get_shipping_parameter and v2.order.get_order_detail pages (read on 2026-11-27).
 */
export const E2E_SHOPEE_SHOP_ID = "880077001";
/** A second shop with the supplier's address in its book, for the supplier-move spec. */
export const E2E_SHOPEE_MOVING_SHOP_ID = "880077002";
/** A shop whose reseller typed the supplier's address with the wrong street number. */
export const E2E_SHOPEE_MISTYPED_SHOP_ID = "880077003";
export const E2E_SHOPEE_ORDER_PREFIX = "E2ESHP";
export const E2E_SHOPEE_NO_PICKUP_PREFIX = "E2ESHPX";
/** Orders the seller takes to a drop-off point: Shopee asks for no pickup address. */
export const E2E_SHOPEE_DROPOFF_PREFIX = "E2ESHPD";
/** Drop-off orders whose parcel has no tracking code yet. */
export const E2E_SHOPEE_NO_TRACKING_PREFIX = "E2ESHPDT";
export const E2E_SHOPEE_CARRIER = "Shopee Xpress";
export const E2E_SHOPEE_TRACKING_CODE = "BR-E2E-001";
/** Drop-off orders whose label Shopee leaves processing until it is asked for a new one. */
export const E2E_SHOPEE_SLOW_DOCUMENT_PREFIX = "E2ESHPDS";
/** Orders that wait for the reseller's note (INVOICE_PENDING) until its XML is uploaded. */
export const E2E_SHOPEE_INVOICE_PENDING_PREFIX = "E2ESHPN";
/** The supplier's fiscal address the tests save, which the shop also has as a pickup address. */
export const E2E_SHOPEE_SUPPLIER_ADDRESS = {
  cep: "35500-024",
  street: "Rua Goiás",
  number: "120",
  complement: "",
  neighborhood: "Centro",
  city: "Divinópolis",
  state: "MG",
  ibgeCode: "3122306",
} as const;

const API_HOST = "openplatform.shopee.com.br";
const PICKUP_DATE_IN_SECONDS = 1_795_000_000;
/** Orders whose pickup was scheduled: their package then reads as arranged. */
const arranged = new Set<string>();
/** Slow-document orders whose label was created again: it then reads as ready. */
const renewed = new Set<string>();
/** Orders whose note XML was uploaded: they then read as ready to ship. */
const invoiced = new Set<string>();

function orderStatusOf(orderNumber: string): string {
  const waitsForNote =
    orderNumber.startsWith(E2E_SHOPEE_INVOICE_PENDING_PREFIX) && !invoiced.has(orderNumber);
  return waitsForNote ? "INVOICE_PENDING" : "READY_TO_SHIP";
}

function success(response: unknown): Response {
  return Response.json({ request_id: "e2e", error: "", message: "", response });
}

function refusal(error: string, message: string): Response {
  return Response.json({ request_id: "e2e", error, message });
}

function orderNumberOf(url: URL, body: unknown): string {
  const fromQuery = url.searchParams.get("order_sn") ?? url.searchParams.get("order_sn_list");
  if (fromQuery !== null) {
    return fromQuery;
  }
  if (body instanceof FormData) {
    const sn = body.get("order_sn");
    return typeof sn === "string" ? sn : "";
  }
  const json = typeof body === "string" && body !== "" ? (JSON.parse(body) as unknown) : null;
  const sn: unknown =
    json !== null && typeof json === "object" ? Reflect.get(json, "order_sn") : undefined;
  return typeof sn === "string" ? sn : "";
}

function pickupAddresses(orderNumber: string) {
  const shopDefault = {
    address_id: 1_001,
    address_flag: ["default_address", "return_address"],
    address: "Avenida Paulista, 1000",
    district: "Bela Vista",
    city: "São Paulo",
    state: "SP",
    zipcode: "01310-100",
    time_slot_list: [{ pickup_time_id: "e2e-slot-a", date: PICKUP_DATE_IN_SECONDS }],
  };
  if (orderNumber.startsWith(E2E_SHOPEE_NO_PICKUP_PREFIX)) {
    return [shopDefault];
  }
  const supplier = E2E_SHOPEE_SUPPLIER_ADDRESS;
  return [
    shopDefault,
    {
      address_id: 2_002,
      address_flag: ["pickup_address"],
      address: `${supplier.street}, ${supplier.number}`,
      district: supplier.neighborhood,
      city: supplier.city,
      state: supplier.state,
      zipcode: supplier.cep,
      time_slot_list: [
        {
          pickup_time_id: "e2e-slot-b",
          date: PICKUP_DATE_IN_SECONDS,
          time_text: "9h às 12h",
          flags: ["recommended"],
        },
      ],
    },
  ];
}

function orderDetail(orderNumber: string): Response {
  return success({
    order_list: [
      {
        order_sn: orderNumber,
        order_status: orderStatusOf(orderNumber),
        split_up: false,
        package_list: [
          {
            package_number: `PKG${orderNumber}`,
            shipping_carrier: E2E_SHOPEE_CARRIER,
            logistics_status: arranged.has(orderNumber)
              ? "LOGISTICS_REQUEST_CREATED"
              : "LOGISTICS_READY",
          },
        ],
      },
    ],
  });
}

/** Takes an NF-e XML file, as upload_invoice_doc does (file_type 4). */
async function uploadInvoice(orderNumber: string, body: unknown): Promise<Response> {
  if (orderStatusOf(orderNumber) !== "INVOICE_PENDING") {
    return refusal(
      "error_param",
      "Wrong parameters, detail: The invoice status is invalid to upload invoice data.",
    );
  }
  const file = body instanceof FormData ? body.get("file") : null;
  const isXml = body instanceof FormData && body.get("file_type") === "4";
  const isNote = file instanceof Blob && (await file.text()).includes("<nfeProc");
  if (!isXml || !isNote) {
    return refusal(
      "error_param",
      "Wrong parameters, detail: Please upload a valid Invoice XML file.",
    );
  }
  invoiced.add(orderNumber);
  return Response.json({ request_id: "e2e", error: "", message: "" });
}

function parcelOf(orderNumber: string) {
  return { order_sn: orderNumber, package_number: `PKG${orderNumber}` };
}

function documentStatus(orderNumber: string): string {
  const slow = orderNumber.startsWith(E2E_SHOPEE_SLOW_DOCUMENT_PREFIX) && !renewed.has(orderNumber);
  return slow ? "PROCESSING" : "READY";
}

const routes: Record<string, (orderNumber: string) => Response> = {
  "/api/v2/order/get_order_detail": orderDetail,
  "/api/v2/logistics/get_shipping_parameter": (orderNumber) =>
    orderNumber.startsWith(E2E_SHOPEE_DROPOFF_PREFIX)
      ? success({ info_needed: { dropoff: [] } })
      : success({
          info_needed: { pickup: ["address_id", "pickup_time_id"] },
          pickup: { address_list: pickupAddresses(orderNumber) },
        }),
  "/api/v2/logistics/ship_order": (orderNumber) => {
    arranged.add(orderNumber);
    return Response.json({ request_id: "e2e", error: "" });
  },
  "/api/v2/logistics/get_shipping_document_result": (orderNumber) =>
    success({
      result_list: [{ ...parcelOf(orderNumber), status: documentStatus(orderNumber) }],
    }),
  "/api/v2/logistics/get_tracking_number": (orderNumber) =>
    success({
      tracking_number: orderNumber.startsWith(E2E_SHOPEE_NO_TRACKING_PREFIX)
        ? ""
        : E2E_SHOPEE_TRACKING_CODE,
    }),
  "/api/v2/logistics/get_shipping_document_parameter": (orderNumber) =>
    success({
      result_list: [
        { ...parcelOf(orderNumber), selectable_shipping_document_type: ["NORMAL_AIR_WAYBILL"] },
      ],
    }),
  "/api/v2/logistics/create_shipping_document": (orderNumber) => {
    renewed.add(orderNumber);
    return success({ result_list: [parcelOf(orderNumber)] });
  },
};

/** The order numbers of a document call's `order_list`, as Shopee takes up to 50 at once. */
function ordersOfDocumentCall(body: unknown): string[] {
  const json = typeof body === "string" ? (JSON.parse(body) as unknown) : null;
  const list: unknown =
    json !== null && typeof json === "object" ? Reflect.get(json, "order_list") : null;
  if (!Array.isArray(list)) {
    return [];
  }
  return list.flatMap((parcel: unknown) => {
    const sn: unknown =
      parcel !== null && typeof parcel === "object" ? Reflect.get(parcel, "order_sn") : null;
    return typeof sn === "string" ? [sn] : [];
  });
}

/** One stand-in PDF with every label asked for, as Shopee answers a batch download. */
function downloadedLabels(orderNumbers: readonly string[]): Response {
  const notes = orderNumbers.map((orderNumber) => `Etiqueta Shopee ${orderNumber}`);
  const pdf = standInLabelPdf(notes, orderNumbers.length, STAND_IN_PAGE.shopeeA4);
  return new Response(pdf, {
    headers: { "content-type": "application/pdf" },
  });
}

/** A title with this word goes to an electronics category, where Shopee's radio question is open. */
export const E2E_SHOPEE_ELECTRONIC_WORD = "fone";
/** A title with this word gets no category suggestion, as the Shopee sandbox answers every title. */
export const E2E_SHOPEE_NO_CATEGORY_WORD = "semcategoria";
const HOME_LEAF_ID = 100_021;
const AUDIO_LEAF_ID = 100_031;
const RADIO_FREQUENCY_ATTRIBUTE = {
  attribute_id: 41,
  name: "Contains Bluetooth, Wi-Fi and/or Radio Frequency Technology?",
  multi_lang: [
    { language: "pt-br", value: "Contém Bluetooth, Wi-fi e/ou Tecnologia de Radio Frequência?" },
  ],
  mandatory: true,
  attribute_info: { input_type: 1 },
  attribute_value_list: [
    { value_id: 501, name: "Sim" },
    { value_id: 502, name: "Não" },
  ],
};
const CATEGORY_TREE = [
  {
    category_id: 100_001,
    parent_category_id: 0,
    has_children: true,
    display_category_name: "Casa e Construção",
  },
  {
    category_id: HOME_LEAF_ID,
    parent_category_id: 100_001,
    has_children: false,
    display_category_name: "Luminárias",
  },
  {
    category_id: 100_002,
    parent_category_id: 0,
    has_children: true,
    display_category_name: "Áudio",
  },
  {
    category_id: AUDIO_LEAF_ID,
    parent_category_id: 100_002,
    has_children: false,
    display_category_name: "Fones de Ouvido",
  },
];

function recommendedLeaf(url: URL): number {
  const title = (url.searchParams.get("item_name") ?? "").toLowerCase();
  return title.includes(E2E_SHOPEE_ELECTRONIC_WORD) ? AUDIO_LEAF_ID : HOME_LEAF_ID;
}

/**
 * The publish screen's calls (cover upload, category, its attributes), shaped like the real
 * v2.media_space.upload_image, v2.product.category_recommend, get_category and
 * get_attribute_tree answers the marketplace tests use.
 */
function catalogAnswer(url: URL): Response | null {
  if (url.pathname === "/api/v2/media_space/upload_image") {
    return success({ image_info: { image_id: "e2e-cover" } });
  }
  if (url.pathname === "/api/v2/product/category_recommend") {
    const title = (url.searchParams.get("item_name") ?? "").toLowerCase();
    if (title.includes(E2E_SHOPEE_NO_CATEGORY_WORD)) {
      return success({ category_id: [] });
    }
    return success({ category_id: [recommendedLeaf(url)] });
  }
  if (url.pathname === "/api/v2/product/get_category") {
    return success({ category_list: CATEGORY_TREE });
  }
  if (url.pathname === "/api/v2/product/get_attribute_tree") {
    const categoryId = Number(url.searchParams.get("category_id_list"));
    return success({
      list: [{ category_id: categoryId, attribute_tree: [RADIO_FREQUENCY_ATTRIBUTE] }],
    });
  }
  return null;
}

/**
 * The shop's address book (v2.logistics.get_address_list and set_address_config, read on
 * 2026-12-09). `E2E_SHOPEE_SHOP_ID` and `E2E_SHOPEE_MOVING_SHOP_ID` have their own address, the
 * pickup and return one, and the supplier's, with no role yet; `E2E_SHOPEE_MISTYPED_SHOP_ID` has
 * the supplier's with another number; any other shop only has its own.
 */
const shopAddressRoles = new Map<string, Map<number, string[]>>();

function addressBookOf(shopId: string): Map<number, string[]> {
  const known = shopAddressRoles.get(shopId);
  if (known !== undefined) {
    return known;
  }
  const book = new Map<number, string[]>([
    [1_001, ["DEFAULT_ADDRESS", "PICK_UP_ADDRESS", "RETURN_ADDRESS"]],
  ]);
  if (shopId === E2E_SHOPEE_SHOP_ID || shopId === E2E_SHOPEE_MOVING_SHOP_ID) {
    book.set(2_002, []);
  }
  if (shopId === E2E_SHOPEE_MISTYPED_SHOP_ID) {
    book.set(2_003, []);
  }
  shopAddressRoles.set(shopId, book);
  return book;
}

function addressListOf(shopId: string): Response {
  const supplier = E2E_SHOPEE_SUPPLIER_ADDRESS;
  const supplierPlace = {
    address: `${supplier.street}, ${supplier.number}`,
    district: supplier.neighborhood,
    city: supplier.city,
    state: supplier.state,
    zipcode: supplier.cep.replace("-", ""),
  };
  const lines: Record<number, object> = {
    1_001: {
      address: "Avenida Paulista, 1000",
      district: "Bela Vista",
      city: "São Paulo",
      state: "SP",
      zipcode: "01310100",
    },
    2_002: supplierPlace,
    2_003: { ...supplierPlace, address: `${supplier.street}, 12` },
  };
  const address_list = [...addressBookOf(shopId)].map(([id, roles]) => ({
    address_id: id,
    region: "BR",
    town: "",
    ...lines[id],
    address_type: roles,
  }));
  return success({ show_pickup_address: false, address_list });
}

/** One role per address: the roles the call gives move to that address from the others. */
function setAddressConfig(shopId: string, body: unknown): Response {
  const json = typeof body === "string" ? (JSON.parse(body) as unknown) : null;
  const config: unknown =
    json !== null && typeof json === "object" ? Reflect.get(json, "address_type_config") : null;
  const id: unknown =
    config !== null && typeof config === "object" ? Reflect.get(config, "address_id") : null;
  const types: unknown =
    config !== null && typeof config === "object" ? Reflect.get(config, "address_type") : null;
  const book = addressBookOf(shopId);
  if (typeof id !== "number" || !book.has(id) || !Array.isArray(types)) {
    return refusal(
      "logistics.address_not_found",
      "The address is invalid. Please check the address.",
    );
  }
  const flags = types.map((type) => (type === "PICKUP_ADDRESS" ? "PICK_UP_ADDRESS" : String(type)));
  for (const [otherId, roles] of book) {
    book.set(otherId, otherId === id ? flags : roles.filter((role) => !flags.includes(role)));
  }
  return Response.json({ request_id: "e2e", error: "", message: "" });
}

function shopAddressAnswer(url: URL, body: unknown): Response | null {
  const shopId = url.searchParams.get("shop_id") ?? "";
  if (url.pathname === "/api/v2/logistics/get_address_list") {
    return addressListOf(shopId);
  }
  if (url.pathname === "/api/v2/logistics/set_address_config") {
    return setAddressConfig(shopId, body);
  }
  return null;
}

export const shopeeStandIn: FetchLike = async (input, init) => {
  const url = new URL(input);
  const catalog = url.host === API_HOST ? catalogAnswer(url) : null;
  if (catalog !== null) {
    return catalog;
  }
  const shopAddresses = url.host === API_HOST ? shopAddressAnswer(url, init?.body) : null;
  if (shopAddresses !== null) {
    return shopAddresses;
  }
  const route = routes[url.pathname];
  const isUpload = url.pathname === "/api/v2/order/upload_invoice_doc";
  const isDownload = url.pathname === "/api/v2/logistics/download_shipping_document";
  if (url.host !== API_HOST || (route === undefined && !isUpload && !isDownload)) {
    return refusal("error_not_found", "Wrong parameters, detail: unknown call.");
  }
  const body = init?.body;
  const documentOrders =
    url.pathname.endsWith("/get_shipping_document_result") ||
    url.pathname.endsWith("/get_shipping_document_parameter") ||
    url.pathname.endsWith("/create_shipping_document") ||
    url.pathname.endsWith("/download_shipping_document")
      ? ordersOfDocumentCall(body)
      : null;
  const orderNumber =
    documentOrders === null ? orderNumberOf(url, body) : (documentOrders[0] ?? "");
  if (!orderNumber.startsWith(E2E_SHOPEE_ORDER_PREFIX)) {
    return refusal("error_not_found", "Wrong parameters, detail: order not found.");
  }
  if (isUpload) {
    return uploadInvoice(orderNumber, body);
  }
  if (isDownload) {
    return downloadedLabels(documentOrders ?? []);
  }
  if (route === undefined) {
    return refusal("error_not_found", "Wrong parameters, detail: unknown call.");
  }
  return route(orderNumber);
};

/** Keys of no real app: the stand-in answers whatever the signature says. */
export const shopeeStandInConfig: ShopeeConfig = {
  partnerId: "2001887",
  partnerKey: "e2e-shopee-key",
  fetchImplementation: shopeeStandIn,
  retry: { retries: 0 },
  // The fictitious products' photos are never fetched: any cover uploads as a tiny PNG.
  downloadImage: async () => ({
    status: 200,
    contentType: "image/png",
    bytes: new Uint8Array([137, 80, 78, 71]),
  }),
};
