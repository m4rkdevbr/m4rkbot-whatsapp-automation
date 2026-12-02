// Writes the two credentials the workflow uses, from environment variables, for
// `n8n import:credentials`. n8n encrypts them with its own key on import.
const fs = require('node:fs');

const env = (name, fallback) => {
  const value = process.env[name] ?? fallback;
  if (value === undefined) throw new Error(`missing environment variable ${name}`);
  return value;
};

const credentials = [
  {
    id: 'm4rkbot-sql',
    name: 'M4rkBot SQL Server',
    type: 'microsoftSql',
    data: {
      server: env('M4RKBOT_SQL_HOST', 'mssql'),
      port: Number(env('M4RKBOT_SQL_PORT', '1433')),
      database: env('M4RKBOT_SQL_DATABASE', 'm4rkbot'),
      user: env('M4RKBOT_SQL_USER', 'sa'),
      password: env('M4RKBOT_SQL_PASSWORD'),
      domain: '',
      tls: true,
      allowUnauthorizedCerts: true, // local container uses a self-signed certificate
      tdsVersion: '7_4',
      connectTimeout: 15000,
      requestTimeout: 15000,
    },
  },
  {
    id: 'm4rkbot-gateway',
    name: 'M4rkBot gateway token',
    type: 'httpHeaderAuth',
    data: { name: 'X-M4rkBot-Token', value: env('M4RKBOT_N8N_TOKEN') },
  },
];

const out = process.argv[2] ?? '/tmp/m4rkbot-credentials.json';
fs.writeFileSync(out, JSON.stringify(credentials, null, 2), { mode: 0o600 });
console.log(`credentials written to ${out}`);
