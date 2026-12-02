// n8n Code node "Parse intent" (mode: Run Once for Each Item).
// Input: the normalized event the gateway posts. Output: intent, arguments and the SQL to run.
// Every value that reaches SQL is escaped or validated here, because the n8n Microsoft SQL
// node runs plain query strings.

const INTENTS = ['menu', 'order', 'status', 'cancel', 'help'];

function normalize(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// The Microsoft SQL node evaluates {{ ... }} inside the final query string, so user text must
// never carry those braces: "{{" becomes "{ {" before quoting.
function defuse(text) {
  return String(text).replace(/\{\{/g, '{ {').replace(/\}\}/g, '} }');
}

function sqlString(value, maxLength) {
  if (value === null || value === undefined) return 'NULL';
  const text = defuse(String(value).slice(0, maxLength)).replace(/'/g, "''");
  return `N'${text}'`;
}

function sqlInt(value) {
  return Number.isSafeInteger(value) ? String(value) : 'NULL';
}

function detectIntent(text) {
  const t = normalize(text);
  if (!t) return { intent: 'help' };

  if (/^(oi|ola|bom dia|boa tarde|boa noite|menu|cardapio|inicio)\b/.test(t)) {
    return { intent: 'menu' };
  }

  let m = t.match(/^(?:pedido|pedir|quero)\s+(?:(\d{1,3})\s*(?:x|un|unidades?)?\s+)?(?:de\s+)?(.+)$/);
  if (m) {
    const quantity = m[1] ? Number(m[1]) : 1;
    const productQuery = m[2].replace(/[^a-z0-9 ]/g, '').trim();
    if (productQuery) return { intent: 'order', quantity, productQuery };
  }

  m = t.match(/^status(?:\s+(?:do\s+pedido\s+)?#?(\d{1,9}))?$/);
  if (m) return { intent: 'status', orderId: m[1] ? Number(m[1]) : null };

  m = t.match(/^cancelar(?:\s+(?:o\s+)?(?:pedido\s+)?#?(\d{1,9}))?$/);
  if (m && m[1]) return { intent: 'cancel', orderId: Number(m[1]) };

  return { intent: 'help' };
}

function parseIntent(event) {
  const text = event.text ?? event.button_id ?? '';
  const parsed = detectIntent(text);
  const waId = String(event.wa_id ?? '').replace(/\D/g, '').slice(0, 20);
  const wa = sqlString(waId, 20);

  let action = null;
  if (parsed.intent === 'menu') action = 'EXEC dbo.usp_menu;';
  if (parsed.intent === 'order') {
    action =
      `EXEC dbo.usp_create_order @wa_id = ${wa}, ` +
      `@product_query = ${sqlString(parsed.productQuery, 80)}, @quantity = ${sqlInt(parsed.quantity)};`;
  }
  if (parsed.intent === 'status') {
    action = `EXEC dbo.usp_order_status @wa_id = ${wa}, @order_id = ${sqlInt(parsed.orderId)};`;
  }
  if (parsed.intent === 'cancel') {
    action = `EXEC dbo.usp_cancel_order @wa_id = ${wa}, @order_id = ${sqlInt(parsed.orderId)};`;
  }

  return {
    message_id: String(event.message_id ?? ''),
    wa_id: waId,
    name: event.name ?? null,
    text,
    intent: parsed.intent,
    route: INTENTS.indexOf(parsed.intent),
    quantity: parsed.quantity ?? null,
    product_query: parsed.productQuery ?? null,
    order_id: parsed.orderId ?? null,
    sql: {
      register:
        `EXEC dbo.usp_register_inbound @message_id = ${sqlString(event.message_id, 128)}, ` +
        `@wa_id = ${wa}, @name = ${sqlString(event.name, 120)}, ` +
        `@body = ${sqlString(text, 1000)}, @intent = ${sqlString(parsed.intent, 20)};`,
      action,
    },
  };
}

// n8n:strip-start
module.exports = { normalize, defuse, sqlString, sqlInt, detectIntent, parseIntent, INTENTS };
// n8n:strip-end
