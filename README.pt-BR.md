# M4rkBot

**Automação orientada a eventos para WhatsApp com n8n e SQL Server.** Clientes fazem, acompanham e cancelam pedidos conversando no WhatsApp; cada mensagem vira uma transação validada e idempotente no SQL Server, sem digitação manual.

🇺🇸 [Read in English](README.md)

> **Sobre este repositório.** Esta é uma **implementação de referência** escrita do zero para o meu portfólio. Ela reproduz a arquitetura de automações de WhatsApp que construí com n8n, mas **não contém código, dados nem credenciais de clientes**. A loja, o cardápio e os números de telefone são fictícios.

[![CI](https://github.com/m4rkdevbr/m4rkbot-whatsapp-automation/actions/workflows/ci.yml/badge.svg)](https://github.com/m4rkdevbr/m4rkbot-whatsapp-automation/actions/workflows/ci.yml)
![Python](https://img.shields.io/badge/python-3.11%2B-blue)
![n8n](https://img.shields.io/badge/n8n-1.123-EA4B71)
![SQL Server](https://img.shields.io/badge/SQL%20Server-2022-CC2927)
![Licença](https://img.shields.io/badge/licen%C3%A7a-MIT-green)

![Fluxo no n8n](docs/n8n-workflow.png)

## Como funciona

```mermaid
sequenceDiagram
    participant U as Cliente (WhatsApp)
    participant M as Meta Cloud API
    participant G as Gateway (FastAPI)
    participant N as Fluxo n8n
    participant S as SQL Server

    U->>M: "pedido 2 pão de queijo"
    M->>G: POST /webhook + X-Hub-Signature-256
    G->>G: valida HMAC, normaliza payload, descarta reenvios
    G-->>M: 200 imediato
    G->>N: evento + X-M4rkBot-Token (retentativas com backoff)
    N->>N: Interpreta a intenção (JS)
    N->>S: usp_register_inbound (id da mensagem é a PK)
    alt mensagem nova
        N->>S: usp_menu / usp_create_order / usp_order_status / usp_cancel_order
        N->>N: Monta a resposta (JS)
        N-->>G: { to, reply }
        N->>S: usp_save_reply
        G->>M: envia mensagem de texto
        M->>U: "Pedido #1 recebido: 2x Pão de queijo, total R$ 24,00"
    else já processada
        N-->>G: { duplicate: true }
    end
```

| Parte | Responsabilidade |
|---|---|
| **Gateway** (`src/m4rkbot_gateway`) | Handshake do webhook da Meta, checagem do `X-Hub-Signature-256`, normalização do payload (texto, botões, listas, mídia), deduplicação em memória, envio assíncrono ao n8n com retentativas, envio das respostas (ou caixa de saída em modo dry-run) |
| **Fluxo n8n** (`n8n/workflow.json`) | Orquestração: interpretação, roteamento, chamadas ao SQL Server, montagem da resposta, trilha de auditoria |
| **Lógica dos Code nodes** (`n8n/src/*.js`) | JavaScript puro, testado com `node --test` e injetado no fluxo por `n8n/build-workflow.js` |
| **SQL Server** (`sql/`) | Schema e stored procedures: clientes, pedidos, itens, mensagens recebidas; transações e checagem de dono ficam no banco |

## O que o bot entende

| Mensagem | Resultado |
|---|---|
| `oi`, `menu`, `cardápio` | Cardápio com preços |
| `pedido 2 pão de queijo`, `quero 3x café` | Cria um pedido (busca sem depender de acento, de 1 a 50 unidades) |
| `status` / `status 12` | Último pedido, ou um específico (só pedidos do próprio número) |
| `cancelar 12` | Cancela enquanto o pedido está `recebido` |
| qualquer outra coisa | Mensagem de ajuda |

Conversa real passando pela stack inteira (gateway → n8n → SQL Server), gerada pelo `scripts/simulate.py`:

```text
> pedido 2 pão de queijo
< Pedido #1 recebido: 2x Pão de queijo (6 un.), total R$ 24,00. Envie *status 1* para acompanhar.
> status
< Pedido #1: recebido, total R$ 24,00.
> cancelar 1
< Pedido #1 cancelado.
```

## Confiabilidade e segurança

- **Autenticidade:** todo webhook é validado com HMAC-SHA256 do App Secret, em tempo constante; o webhook do n8n só aceita chamadas com o token de cabeçalho do gateway.
- **Idempotência em duas camadas:** o WhatsApp reenvia mensagens, então o gateway descarta ids repetidos em memória e o SQL Server garante isso de forma durável (o id da mensagem é a chave primária de `inbound_messages`). Um reenvio nunca cria um segundo pedido.
- **Confirmação rápida:** o gateway responde à Meta na hora e processa em segundo plano, para que etapas lentas não gerem reenvios.
- **Retentativas:** erros de rede e 5xx do n8n são repetidos com backoff exponencial; 4xx não.
- **SQL injection:** o node de SQL Server do n8n executa a query como texto, então todo valor é escapado ou validado no Code node antes: o texto do produto é reduzido a letras e números, ids precisam ser inteiros e strings levam aspas duplicadas.
- **Injeção de expressão do n8n:** o node de SQL também avalia `{{ ... }}` dentro da query final, então chaves enviadas pelo usuário são neutralizadas antes. Os dois casos têm teste.
- **Dono do pedido:** status e cancelamento só enxergam pedidos do número que enviou a mensagem.
- **Auditoria:** cada mensagem recebida fica gravada com a intenção detectada e a resposta enviada.

## Como rodar

### Stack completa com Docker

```bash
cp .env.example .env      # defina senhas e tokens
docker compose up --build
```

Isso sobe o SQL Server, aplica `sql/*.sql`, sobe o n8n com o fluxo importado e ativo (editor em http://localhost:5678) e o gateway em http://localhost:8000. Depois, converse com o bot:

```bash
pip install httpx
M4RKBOT_APP_SECRET=<o mesmo do .env> python scripts/simulate.py "oi" "pedido 2 pão de queijo" "status"
```

### Conectar um número real de WhatsApp

1. Crie um app com o produto WhatsApp no painel de desenvolvedores da Meta.
2. Exponha o gateway em HTTPS e cadastre `https://<host>/webhook` com o seu `M4RKBOT_VERIFY_TOKEN`; assine o campo `messages`.
3. Defina `M4RKBOT_APP_SECRET`, `M4RKBOT_WHATSAPP_TOKEN`, `M4RKBOT_PHONE_NUMBER_ID` e `M4RKBOT_SEND_MODE=cloud_api`.

## Testes

```bash
pip install -e ".[dev]" && pytest     # gateway: 15 testes
npm test                              # lógica dos Code nodes: 17 testes
npm run check                         # workflow.json bate com o código testado
```

O CI roda as duas suítes e um **job ponta a ponta** que sobe SQL Server e n8n a partir deste repositório, envia uma conversa pelo gateway e confere as respostas.

## Estrutura

```text
src/m4rkbot_gateway/   Gateway FastAPI (assinatura, normalização, dedupe, clientes, app)
n8n/src/               Lógica dos Code nodes (parse-intent.js, build-reply.js)
n8n/build-workflow.js  Gera o n8n/workflow.json
n8n/entrypoint.sh      Importa credenciais e fluxo, ativa e inicia o n8n
sql/                   Schema, stored procedures e cardápio fictício
scripts/simulate.py    Envia mensagens de teste assinadas e mostra as respostas
samples/               Exemplos de payload da WhatsApp Cloud API
```

## Stack

n8n, JavaScript, Python, FastAPI, httpx, SQL Server (stored procedures T-SQL), WhatsApp Cloud API, webhooks, Docker Compose, GitHub Actions.

## Autor

**Fábio Marques**, Full-Stack & AI Engineer · [GitHub](https://github.com/m4rkdevbr) · [LinkedIn](https://www.linkedin.com/in/m4rkdev/)

Licença MIT.
