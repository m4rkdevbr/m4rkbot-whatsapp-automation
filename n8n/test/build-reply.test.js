const test = require('node:test');
const assert = require('node:assert/strict');
const { brl, buildReply, HELP } = require('../src/build-reply');

const ctx = (extra) => ({ message_id: 'wamid.1', wa_id: '5511999990000', ...extra });

test('brl formats cents', () => {
  assert.equal(brl(1200), 'R$ 12,00');
  assert.equal(brl(750), 'R$ 7,50');
});

test('menu lists products and greets by first name', () => {
  const out = buildReply(ctx({ intent: 'menu', name: 'Ana Souza' }), [
    { sku: 'PQ01', name: 'Pão de queijo (6 un.)', price_cents: 1200 },
  ]);
  assert.match(out.reply, /^Olá, Ana!/);
  assert.match(out.reply, /Pão de queijo \(6 un\.\) \(PQ01\): R\$ 12,00/);
});

test('order confirmation and failures', () => {
  const ok = buildReply(ctx({ intent: 'order' }), [
    { ok: true, order_id: 5, product: 'Café coado 300 ml', quantity: 2, total_cents: 1600 },
  ]);
  assert.equal(
    ok.reply,
    'Pedido #5 recebido: 2x Café coado 300 ml, total R$ 16,00. Envie *status 5* para acompanhar.',
  );
  const missing = buildReply(ctx({ intent: 'order', product_query: 'pizza' }), [
    { ok: false, reason: 'product_not_found' },
  ]);
  assert.match(missing.reply, /Não encontrei "pizza"/);
});

test('status with no rows', () => {
  assert.match(buildReply(ctx({ intent: 'status' }), [{}]).reply, /ainda não tem pedidos/);
  assert.match(
    buildReply(ctx({ intent: 'status', order_id: 9 }), []).reply,
    /Não encontrei o pedido #9/,
  );
});

test('cancel outcomes', () => {
  assert.equal(
    buildReply(ctx({ intent: 'cancel', order_id: 3 }), [{ ok: true, order_id: 3 }]).reply,
    'Pedido #3 cancelado.',
  );
  assert.match(
    buildReply(ctx({ intent: 'cancel', order_id: 3 }), [{ ok: false, reason: 'status_pronto' }])
      .reply,
    /não pode mais ser cancelado \(status: pronto para retirada\)/,
  );
});

test('help and the save statement escape quotes', () => {
  const out = buildReply(ctx({ intent: 'help', message_id: "a'b" }), []);
  assert.equal(out.reply, HELP);
  assert.match(out.sql_save, /^EXEC dbo\.usp_save_reply @message_id = N'a''b'/);
});

test('reply SQL never contains n8n expression braces', () => {
  const out = buildReply(ctx({ intent: 'menu', name: '{{ $env.X }}' }), []);
  assert.doesNotMatch(out.sql_save, /\{\{|\}\}/);
});
