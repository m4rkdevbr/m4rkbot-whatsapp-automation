# M4rkBot

**Event-driven WhatsApp automation with n8n and SQL Server.** Customers place, track and cancel orders by chatting on WhatsApp; every message becomes a validated, idempotent transaction in SQL Server, with no manual data entry.

🇧🇷 [Leia em português](README.pt-BR.md)

> **About this repository.** This is a **reference implementation** written from scratch for my portfolio. It reproduces the architecture of WhatsApp automations I built with n8n, but it contains **no client code, data or credentials**. The store, catalog and phone numbers are fictional.

[![CI](https://github.com/m4rkdevbr/m4rkbot-whatsapp-automation/actions/workflows/ci.yml/badge.svg)](https://github.com/m4rkdevbr/m4rkbot-whatsapp-automation/actions/workflows/ci.yml)
![Python](https://img.shields.io/badge/python-3.11%2B-blue)
![n8n](https://img.shields.io/badge/n8n-1.123-EA4B71)
![SQL Server](https://img.shields.io/badge/SQL%20Server-2022-CC2927)
![License](https://img.shields.io/badge/license-MIT-green)

![n8n workflow](docs/n8n-workflow.png)

## How it works

```mermaid
sequenceDiagram
    participant U as Customer (WhatsApp)
    participant M as Meta Cloud API
    participant G as Gateway (FastAPI)
    participant N as n8n workflow
    participant S as SQL Server

    U->>M: "pedido 2 pão de queijo"
    M->>G: POST /webhook + X-Hub-Signature-256
    G->>G: verify HMAC, normalize payload, drop re-deliveries
    G-->>M: 200 right away
    G->>N: event + X-M4rkBot-Token (retries with backoff)
    N->>N: Parse intent (JS)
    N->>S: usp_register_inbound (message id is the PK)
    alt new message
        N->>S: usp_menu / usp_create_order / usp_order_status / usp_cancel_order
        N->>N: Build reply (JS)
        N-->>G: { to, reply }
        N->>S: usp_save_reply
        G->>M: send text message
        M->>U: "Pedido #1 recebido: 2x Pão de queijo, total R$ 24,00"
    else already processed
        N-->>G: { duplicate: true }
    end
```

| Part | Responsibility |
|---|---|
| **Gateway** (`src/m4rkbot_gateway`) | Meta webhook handshake, `X-Hub-Signature-256` check, payload normalization (text, buttons, lists, media), in-memory dedupe, async hand-off to n8n with retries, sending replies (or keeping them in a dry-run outbox) |
| **n8n workflow** (`n8n/workflow.json`) | Orchestration: intent parsing, routing, SQL Server calls, reply building, audit trail |
| **Code node logic** (`n8n/src/*.js`) | Plain JavaScript, unit-tested with `node --test`, injected into the workflow by `n8n/build-workflow.js` |
| **SQL Server** (`sql/`) | Schema and stored procedures: customers, orders, order items, inbound messages; transactions and ownership checks live in the database |

## What the bot understands

| Message | Result |
|---|---|
| `oi`, `menu`, `cardápio` | Catalog with prices |
| `pedido 2 pão de queijo`, `quero 3x café` | Creates an order (accent-insensitive product match, 1 to 50 units) |
| `status` / `status 12` | Latest order, or a specific one (only the sender's own orders) |
| `cancelar 12` | Cancels it while it is still `recebido` |
| anything else | Help message |

Real conversation through the full stack (gateway → n8n → SQL Server), from `scripts/simulate.py`:

```text
> pedido 2 pão de queijo
< Pedido #1 recebido: 2x Pão de queijo (6 un.), total R$ 24,00. Envie *status 1* para acompanhar.
> status
< Pedido #1: recebido, total R$ 24,00.
> cancelar 1
< Pedido #1 cancelado.
```

## Reliability and security

- **Authenticity:** every webhook is checked against the App Secret with HMAC-SHA256 in constant time; the n8n webhook only accepts calls carrying the gateway's header token.
- **Idempotency in two layers:** WhatsApp re-delivers messages, so the gateway drops repeated ids in memory and SQL Server enforces it durably (the message id is the primary key of `inbound_messages`). A duplicate never creates a second order.
- **Fast acknowledgement:** the gateway answers Meta immediately and processes in the background, so slow steps don't trigger re-deliveries.
- **Retries:** network errors and 5xx from n8n are retried with exponential backoff; 4xx are not.
- **SQL injection:** the n8n SQL Server node runs plain query strings, so every value is escaped or validated in the Code node before it gets there: product text is reduced to letters and digits, ids must be integers, strings are quoted with doubled apostrophes.
- **n8n expression injection:** the SQL node also evaluates `{{ ... }}` inside the final query, so braces sent by users are defused before quoting. Both cases have tests.
- **Ownership:** status and cancel only see orders that belong to the sender's number.
- **Audit trail:** each inbound message is stored with its detected intent and the reply sent.

## Run it

### Full stack with Docker

```bash
cp .env.example .env      # set passwords and tokens
docker compose up --build
```

This starts SQL Server, applies `sql/*.sql`, starts n8n with the workflow imported and active (editor at http://localhost:5678), and the gateway at http://localhost:8000. Then chat with it:

```bash
pip install httpx
M4RKBOT_APP_SECRET=<same as .env> python scripts/simulate.py "oi" "pedido 2 pão de queijo" "status"
```

### Connect a real WhatsApp number

1. Create an app with the WhatsApp product in the Meta developer dashboard.
2. Expose the gateway over HTTPS and register `https://<host>/webhook` with your `M4RKBOT_VERIFY_TOKEN`; subscribe to the `messages` field.
3. Set `M4RKBOT_APP_SECRET`, `M4RKBOT_WHATSAPP_TOKEN`, `M4RKBOT_PHONE_NUMBER_ID` and `M4RKBOT_SEND_MODE=cloud_api`.

## Tests

```bash
pip install -e ".[dev]" && pytest     # gateway: 15 tests
npm test                              # n8n Code node logic: 17 tests
npm run check                         # workflow.json matches the tested sources
```

CI runs both suites and an **end-to-end job** that starts SQL Server and n8n from this repository, sends a conversation through the gateway and checks the replies.

## Project layout

```text
src/m4rkbot_gateway/   FastAPI gateway (signature, normalize, dedupe, clients, app)
n8n/src/               Code node logic (parse-intent.js, build-reply.js)
n8n/build-workflow.js  Generates n8n/workflow.json
n8n/entrypoint.sh      Imports credentials and workflow, activates it, starts n8n
sql/                   Schema, stored procedures and fictional catalog
scripts/simulate.py    Sends signed test messages and prints the replies
samples/               WhatsApp Cloud API payload examples
```

## Stack

n8n, JavaScript, Python, FastAPI, httpx, SQL Server (T-SQL stored procedures), WhatsApp Cloud API, webhooks, Docker Compose, GitHub Actions.

## Author

**Fábio Marques**, Full-Stack & AI Engineer · [GitHub](https://github.com/m4rkdevbr) · [LinkedIn](https://www.linkedin.com/in/m4rkdev/)

MIT License.
