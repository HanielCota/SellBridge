/**
 * Shopee names one refusal in two ways: the reference's error lists say `error_server`, while its
 * own response examples carry the module in front (`product.error_param` in
 * v2.product.update_stock, `common.error_auth` in v2.push.get_app_push_config). Every list of
 * names in the connector is written without the module, so a name is compared in that form.
 *
 * `error.param` (v2.product.update_stock) is a name of its own, not a module and a name.
 */
const MODULE_PREFIX_PATTERN = /^(?!error\.)[a-z][a-z0-9_]*\./;

/** The error name without its module: `product.error_server` becomes `error_server`. */
export function bareShopeeErrorName(error: string): string {
  return error.replace(MODULE_PREFIX_PATTERN, "");
}

/**
 * The cause codes of a refusal: the name as Shopee sent it, for support, and the one without the
 * module, so a check written in either form finds it.
 */
export function shopeeErrorCauses(error: string): string[] {
  if (error === "") {
    return [];
  }
  return [...new Set([error, bareShopeeErrorName(error)])];
}
