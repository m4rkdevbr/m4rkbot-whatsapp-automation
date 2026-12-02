import json
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from m4rkbot_gateway import app as app_module
from m4rkbot_gateway.clients import N8nClient, WhatsAppSender
from m4rkbot_gateway.config import Settings
from m4rkbot_gateway.signature import sign

SAMPLES = Path(__file__).parent.parent / "samples"


@pytest.fixture
def settings() -> Settings:
    return Settings(
        verify_token="verify-123",
        app_secret="secret-abc",
        n8n_webhook_url="http://n8n.test/webhook/m4rkbot/inbound",
        n8n_token="n8n-token",
        send_mode="dry_run",
        n8n_retries=3,
    )


class FakeN8n:
    """Stands in for the workflow: echoes a reply and records what it received."""

    def __init__(self):
        self.calls: list[dict] = []
        self.fail_times = 0

    def handler(self, request: httpx.Request) -> httpx.Response:
        if self.fail_times:
            self.fail_times -= 1
            return httpx.Response(502)
        event = json.loads(request.content)
        self.calls.append({"event": event, "token": request.headers.get("X-M4rkBot-Token")})
        return httpx.Response(200, json={"to": event["wa_id"], "reply": f"eco: {event['text']}"})


@pytest.fixture
def fake_n8n() -> FakeN8n:
    return FakeN8n()


@pytest.fixture
def gateway(settings, fake_n8n):
    http = httpx.Client(transport=httpx.MockTransport(fake_n8n.handler))
    gw = app_module.Gateway(
        settings, N8nClient(settings, http=http, sleep=lambda _: None), WhatsAppSender(settings)
    )
    app_module.app.dependency_overrides[app_module.get_gateway] = lambda: gw
    yield gw
    app_module.app.dependency_overrides.clear()


@pytest.fixture
def client(gateway) -> TestClient:
    return TestClient(app_module.app)


@pytest.fixture
def post_signed(client, settings):
    def _post(payload: dict | bytes, secret: str | None = None):
        body = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
        return client.post(
            "/webhook",
            content=body,
            headers={
                "Content-Type": "application/json",
                "X-Hub-Signature-256": sign(body, secret or settings.app_secret),
            },
        )

    return _post


def load(name: str) -> dict:
    return json.loads((SAMPLES / name).read_text(encoding="utf-8"))
