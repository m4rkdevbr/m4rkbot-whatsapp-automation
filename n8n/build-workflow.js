// Builds n8n/workflow.json from the tested Code node sources in n8n/src.
// Run: node n8n/build-workflow.js   (CI fails if the committed file is out of date)
const fs = require('node:fs');
const path = require('node:path');

const src = (name) =>
  fs
    .readFileSync(path.join(__dirname, 'src', name), 'utf8')
    .replace(/\/\/ n8n:strip-start[\s\S]*?\/\/ n8n:strip-end\n?/, '')
    .trimEnd();

const SQL_CREDENTIAL = { microsoftSql: { id: 'm4rkbot-sql', name: 'M4rkBot SQL Server' } };
const parseCtx = "$('Parse intent').first().json";

const sqlNode = (name, query, position, extra = {}) => ({
  id: name.toLowerCase().replace(/\W+/g, '-'),
  name,
  type: 'n8n-nodes-base.microsoftSql',
  typeVersion: 1.1,
  position,
  parameters: { operation: 'executeQuery', query },
  credentials: SQL_CREDENTIAL,
  ...extra,
});

const nodes = [
  {
    id: 'inbound',
    name: 'WhatsApp inbound',
    type: 'n8n-nodes-base.webhook',
    typeVersion: 2,
    position: [0, 300],
    webhookId: '6d2c1f0e-5b7a-4c39-9a51-0f4b8e2d7a11',
    parameters: {
      httpMethod: 'POST',
      path: 'm4rkbot/inbound',
      authentication: 'headerAuth',
      responseMode: 'responseNode',
      options: {},
    },
    credentials: { httpHeaderAuth: { id: 'm4rkbot-gateway', name: 'M4rkBot gateway token' } },
  },
  {
    id: 'parse-intent',
    name: 'Parse intent',
    type: 'n8n-nodes-base.code',
    typeVersion: 2,
    position: [220, 300],
    parameters: {
      mode: 'runOnceForEachItem',
      jsCode: `${src('parse-intent.js')}\n\nreturn { json: parseIntent($json.body ?? $json) };`,
    },
  },
  sqlNode('Register message', '={{ $json.sql.register }}', [440, 300]),
  {
    id: 'route',
    name: 'Route by intent',
    type: 'n8n-nodes-base.switch',
    typeVersion: 3.2,
    position: [660, 300],
    parameters: {
      mode: 'expression',
      numberOutputs: 6,
      output: `={{ $json.is_new ? ${parseCtx}.route : 5 }}`,
    },
  },
  sqlNode('Menu', `={{ ${parseCtx}.sql.action }}`, [900, 0], { alwaysOutputData: true }),
  sqlNode('Create order', `={{ ${parseCtx}.sql.action }}`, [900, 150], { alwaysOutputData: true }),
  sqlNode('Order status', `={{ ${parseCtx}.sql.action }}`, [900, 300], { alwaysOutputData: true }),
  sqlNode('Cancel order', `={{ ${parseCtx}.sql.action }}`, [900, 450], { alwaysOutputData: true }),
  {
    id: 'build-reply',
    name: 'Build reply',
    type: 'n8n-nodes-base.code',
    typeVersion: 2,
    position: [1140, 300],
    parameters: {
      mode: 'runOnceForAllItems',
      jsCode:
        `${src('build-reply.js')}\n\n` +
        `const ctx = ${parseCtx};\n` +
        `return [{ json: buildReply(ctx, $input.all().map((i) => i.json)) }];`,
    },
  },
  {
    id: 'respond',
    name: 'Respond to gateway',
    type: 'n8n-nodes-base.respondToWebhook',
    typeVersion: 1.1,
    position: [1360, 300],
    parameters: {
      respondWith: 'json',
      responseBody:
        '={{ { "message_id": $json.message_id, "to": $json.to, "intent": $json.intent, "reply": $json.reply } }}',
      options: {},
    },
  },
  sqlNode('Save reply', '={{ $json.sql_save }}', [1580, 300]),
  {
    id: 'respond-duplicate',
    name: 'Respond duplicate',
    type: 'n8n-nodes-base.respondToWebhook',
    typeVersion: 1.1,
    position: [900, 620],
    parameters: {
      respondWith: 'json',
      responseBody: '={{ { "duplicate": true, "reply": null } }}',
      options: {},
    },
  },
];

const link = (node, index = 0) => ({ node, type: 'main', index });
const connections = {
  'WhatsApp inbound': { main: [[link('Parse intent')]] },
  'Parse intent': { main: [[link('Register message')]] },
  'Register message': { main: [[link('Route by intent')]] },
  'Route by intent': {
    main: [
      [link('Menu')],
      [link('Create order')],
      [link('Order status')],
      [link('Cancel order')],
      [link('Build reply')],
      [link('Respond duplicate')],
    ],
  },
  Menu: { main: [[link('Build reply')]] },
  'Create order': { main: [[link('Build reply')]] },
  'Order status': { main: [[link('Build reply')]] },
  'Cancel order': { main: [[link('Build reply')]] },
  'Build reply': { main: [[link('Respond to gateway')]] },
  'Respond to gateway': { main: [[link('Save reply')]] },
};

const workflow = {
  id: 'm4rkbotInbound01',
  name: 'M4rkBot: WhatsApp orders',
  active: false,
  nodes,
  connections,
  settings: { executionOrder: 'v1' },
  pinData: {},
  meta: { templateCredsSetupCompleted: true },
  tags: [],
};

const out = path.join(__dirname, 'workflow.json');
const json = JSON.stringify(workflow, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (fs.readFileSync(out, 'utf8') !== json) {
    console.error('n8n/workflow.json is out of date: run node n8n/build-workflow.js');
    process.exit(1);
  }
  console.log('workflow.json is up to date');
} else {
  fs.writeFileSync(out, json);
  console.log(`wrote ${out}`);
}
