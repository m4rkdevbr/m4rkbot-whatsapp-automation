// n8n Code node "Build reply" (mode: Run Once for All Items).
// Input: the rows returned by the SQL Server branch (or nothing for "help").
// Output: one item with the WhatsApp reply text and the SQL that stores it.

function brl(cents) {
  return 'R$ ' + (Number(cents) / 100).toFixed(2).replace('.', ',');
}

const STATUS_LABEL = {
  recebido: 'recebido',
  em_preparo: 'em preparo',
  pronto: 'pronto para retirada',
  cancelado: 'cancelado',
};

const HELP =
  'Posso ajudar com:\n' +
  '• *menu* para ver o cardápio\n' +
  '• *pedido 2 pão de queijo* para pedir\n' +
  '• *status* ou *status 12* para acompanhar\n' +
  '• *cancelar 12* para cancelar um pedido recebido';

function buildReply(ctx, rows) {
  const data = (rows ?? []).filter((r) => r && Object.keys(r).length > 0);
  const first = data[0] ?? {};
  let reply;

  switch (ctx.intent) {
    case 'menu': {
      const greeting = ctx.name ? `Olá, ${String(ctx.name).split(' ')[0]}!` : 'Olá!';
      const lines = data.map((p) => `• ${p.name} (${p.sku}): ${brl(p.price_cents)}`);
      reply = `${greeting} Este é o cardápio de hoje:\n${lines.join('\n')}\n\nPara pedir, envie por exemplo: *pedido 2 pão de queijo*`;
      break;
    }
    case 'order':
      if (first.ok === true || first.ok === 1) {
        reply =
          `Pedido #${first.order_id} recebido: ${first.quantity}x ${first.product}, ` +
          `total ${brl(first.total_cents)}. Envie *status ${first.order_id}* para acompanhar.`;
      } else if (first.reason === 'invalid_quantity') {
        reply = 'A quantidade precisa ser de 1 a 50 unidades.';
      } else {
        reply = `Não encontrei "${ctx.product_query}" no cardápio. Envie *menu* para ver as opções.`;
      }
      break;
    case 'status':
      reply = first.order_id
        ? `Pedido #${first.order_id}: ${STATUS_LABEL[first.status] ?? first.status}, total ${brl(first.total_cents)}.`
        : ctx.order_id
          ? `Não encontrei o pedido #${ctx.order_id} neste número.`
          : 'Você ainda não tem pedidos. Envie *menu* para começar.';
      break;
    case 'cancel':
      if (first.ok === true || first.ok === 1) reply = `Pedido #${first.order_id} cancelado.`;
      else if (first.reason === 'not_found') reply = `Não encontrei o pedido #${ctx.order_id} neste número.`;
      else {
        const status = String(first.reason ?? '').replace('status_', '');
        reply = `O pedido #${ctx.order_id} não pode mais ser cancelado (status: ${STATUS_LABEL[status] ?? status}).`;
      }
      break;
    default:
      reply = HELP;
  }

  const sql = (v) => String(v).replace(/\{\{/g, '{ {').replace(/\}\}/g, '} }').replace(/'/g, "''");
  const escaped = sql(reply.slice(0, 2000));
  const messageId = sql(String(ctx.message_id).slice(0, 128));
  return {
    message_id: ctx.message_id,
    to: ctx.wa_id,
    intent: ctx.intent,
    reply,
    sql_save: `EXEC dbo.usp_save_reply @message_id = N'${messageId}', @reply = N'${escaped}';`,
  };
}

// n8n:strip-start
module.exports = { brl, buildReply, HELP };
// n8n:strip-end
