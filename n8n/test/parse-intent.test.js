const test = require('node:test');
const assert = require('node:assert/strict');
const { detectIntent, parseIntent, sqlString } = require('../src/parse-intent');

test('greetings and menu words open the menu', () => {
  for (const text of ['oi', 'Olá!', 'Bom dia', 'MENU', 'cardápio']) {
    assert.equal(detectIntent(text).intent, 'menu', text);
  }
});

test('orders accept quantity in several shapes', () => {
  assert.deepEqual(detectIntent('pedido 2 pão de queijo'), {
    intent: 'order',
    quantity: 2,
    productQuery: 'pao de queijo',
  });
  assert.deepEqual(detectIntent('Quero 3x café coado'), {
    intent: 'order',
    quantity: 3,
    productQuery: 'cafe coado',
  });
  assert.deepEqual(detectIntent('pedir coxinha'), {
    intent: 'order',
    quantity: 1,
    productQuery: 'coxinha',
  });
});

test('status with and without order id', () => {
  assert.deepEqual(detectIntent('status'), { intent: 'status', orderId: null });
  assert.deepEqual(detectIntent('Status do pedido #12'), { intent: 'status', orderId: 12 });
});

test('cancel needs an order id', () => {
  assert.deepEqual(detectIntent('cancelar 7'), { intent: 'cancel', orderId: 7 });
  assert.equal(detectIntent('cancelar').intent, 'help');
});

test('anything else falls back to help', () => {
  assert.equal(detectIntent('qual o horário?').intent, 'help');
  assert.equal(detectIntent('').intent, 'help');
});

test('sqlString escapes quotes and truncates', () => {
  assert.equal(sqlString("d'água", 80), "N'd''água'");
  assert.equal(sqlString('abcdef', 3), "N'abc'");
  assert.equal(sqlString(null, 3), 'NULL');
});

test('parseIntent builds safe SQL for an order', () => {
  const out = parseIntent({
    message_id: 'wamid.ABC',
    wa_id: '+55 11 99999-0000',
    name: "Ana D'Ávila",
    text: 'pedido 2 pão de queijo',
  });
  assert.equal(out.intent, 'order');
  assert.equal(out.route, 1);
  assert.equal(out.wa_id, '5511999990000');
  assert.match(out.sql.register, /@name = N'Ana D''Ávila'/);
  assert.equal(
    out.sql.action,
    "EXEC dbo.usp_create_order @wa_id = N'5511999990000', @product_query = N'pao de queijo', @quantity = 2;",
  );
});

test('injection attempts never leave the string literal', () => {
  const out = parseIntent({
    message_id: "x'; DROP TABLE dbo.orders;--",
    wa_id: '1',
    text: "pedido 1 pão'; DROP TABLE dbo.orders;--",
  });
  // product text is reduced to [a-z0-9 ] before it reaches SQL
  assert.match(out.sql.action, /@product_query = N'pao drop table dboorders'/);
  // ids are escaped by doubling quotes
  assert.match(out.sql.register, /@message_id = N'x''; DROP TABLE dbo\.orders;--'/);
});

test('button replies are routed like typed text', () => {
  const out = parseIntent({ message_id: 'm', wa_id: '1', text: null, button_id: 'status' });
  assert.equal(out.intent, 'status');
});

test('n8n expression braces from users are defused before reaching the SQL node', () => {
  const out = parseIntent({ message_id: 'm', wa_id: '1', name: '{{ $env.SECRET }}', text: 'oi {{1+1}}' });
  assert.doesNotMatch(out.sql.register, /\{\{|\}\}/);
  assert.match(out.sql.register, /@name = N'\{ \{ \$env\.SECRET \} \}'/);
});
