const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");

/** The stand-in for the Shopee consent screen: two buttons, nothing to type. */
export function demoShopeeAuthorizePage(input: {
  state: string;
  redirectUri: string;
  shopName: string;
}): string {
  const hidden = `<input type="hidden" name="state" value="${escapeHtml(input.state)}"><input type="hidden" name="redirect_uri" value="${escapeHtml(input.redirectUri)}">`;
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Autorizar na Shopee (demonstração)</title>
<style>
  body { margin: 0; font-family: system-ui, sans-serif; background: #f5f5f5; color: #222; }
  main { max-width: 420px; margin: 0 auto; padding: 32px 20px; }
  .card { background: #fff; border-radius: 12px; padding: 24px; box-shadow: 0 1px 3px rgb(0 0 0 / 12%); }
  .tag { display: inline-block; background: #fff3cd; color: #6b4e00; border-radius: 6px; padding: 4px 8px; font-size: 14px; }
  h1 { font-size: 22px; margin: 16px 0 8px; }
  p { line-height: 1.5; }
  form { margin: 0; }
  button { width: 100%; min-height: 48px; border-radius: 8px; font-size: 17px; cursor: pointer; margin-top: 12px; }
  .allow { background: #ee4d2d; color: #fff; border: 0; }
  .deny { background: #fff; color: #222; border: 1px solid #bbb; }
  button:focus-visible { outline: 3px solid #1a73e8; outline-offset: 2px; }
</style>
</head>
<body>
<main>
  <div class="card">
    <span class="tag">Demonstração: nada é enviado à Shopee</span>
    <h1>Ligar a loja "${escapeHtml(input.shopName)}" ao SellBridge?</h1>
    <p>O SellBridge vai publicar e atualizar os produtos da sua loja na Shopee.</p>
    <form method="get">${hidden}<input type="hidden" name="decision" value="allow"><button class="allow" type="submit">Autorizar</button></form>
    <form method="get">${hidden}<input type="hidden" name="decision" value="deny"><button class="deny" type="submit">Recusar</button></form>
  </div>
</main>
</body>
</html>`;
}
