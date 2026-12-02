"""FastAPI app: WhatsApp webhook in, n8n in the middle, WhatsApp reply out."""

import json
import logging
from typing import Annotated

from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Query, Request
from fastapi.responses import PlainTextResponse

from . import __version__
from .clients import N8nClient, N8nError, WhatsAppSender
from .config import Settings, get_settings
from .dedupe import SeenMessages
from .normalize import InboundMessage, extract_messages
from .signature import is_valid

log = logging.getLogger("m4rkbot")
logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")


class Gateway:
    def __init__(self, settings: Settings, n8n: N8nClient, sender: WhatsAppSender):
        self.settings = settings
        self.n8n = n8n
        self.sender = sender
        self.seen = SeenMessages(settings.dedupe_ttl_s)
        self.stats = {"received": 0, "duplicates": 0, "replied": 0, "failed": 0}

    def handle(self, message: InboundMessage) -> None:
        try:
            result = self.n8n.process(message.model_dump())
        except N8nError:
            self.stats["failed"] += 1
            log.exception("workflow failed for %s", message.message_id)
            return
        reply = result.get("reply")
        if reply:
            self.sender.send_text(result.get("to") or message.wa_id, reply)
            self.stats["replied"] += 1


_gateway: Gateway | None = None


def get_gateway() -> Gateway:
    global _gateway
    if _gateway is None:
        s = get_settings()
        _gateway = Gateway(s, N8nClient(s), WhatsAppSender(s))
    return _gateway


GatewayDep = Annotated[Gateway, Depends(get_gateway)]

app = FastAPI(title="M4rkBot gateway", version=__version__)


@app.get("/health")
def health(gw: GatewayDep) -> dict:
    return {"status": "ok", "version": __version__, "send_mode": gw.settings.send_mode, **gw.stats}


@app.get("/webhook", response_class=PlainTextResponse)
def verify(
    gw: GatewayDep,
    mode: Annotated[str | None, Query(alias="hub.mode")] = None,
    token: Annotated[str | None, Query(alias="hub.verify_token")] = None,
    challenge: Annotated[str | None, Query(alias="hub.challenge")] = None,
) -> str:
    """Handshake Meta runs when the webhook URL is registered."""
    if mode == "subscribe" and token == gw.settings.verify_token and challenge:
        return challenge
    raise HTTPException(status_code=403, detail="verification failed")


@app.post("/webhook")
async def receive(request: Request, background: BackgroundTasks, gw: GatewayDep) -> dict:
    body = await request.body()
    if not is_valid(body, request.headers.get("X-Hub-Signature-256"), gw.settings.app_secret):
        raise HTTPException(status_code=401, detail="invalid signature")
    try:
        payload = json.loads(body)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="invalid JSON") from exc

    accepted = 0
    for message in extract_messages(payload):
        gw.stats["received"] += 1
        if not gw.seen.first_time(message.message_id):
            gw.stats["duplicates"] += 1
            continue
        accepted += 1
        # Answer Meta right away (it retries slow webhooks) and process after the response.
        background.add_task(gw.handle, message)
    return {"accepted": accepted}


@app.get("/outbox")
def outbox(gw: GatewayDep) -> list[dict]:
    """Replies kept in dry-run mode, for demos and tests."""
    if gw.settings.send_mode != "dry_run":
        raise HTTPException(status_code=404)
    return gw.sender.outbox
