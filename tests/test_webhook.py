import json

from conftest import load


def test_verification_handshake(client):
    ok = client.get(
        "/webhook",
        params={"hub.mode": "subscribe", "hub.verify_token": "verify-123", "hub.challenge": "42"},
    )
    assert ok.status_code == 200 and ok.text == "42"

    bad = client.get(
        "/webhook",
        params={"hub.mode": "subscribe", "hub.verify_token": "wrong", "hub.challenge": "42"},
    )
    assert bad.status_code == 403


def test_rejects_missing_or_wrong_signature(client, post_signed):
    body = json.dumps(load("text-message.json")).encode()
    assert client.post("/webhook", content=body).status_code == 401
    assert post_signed(body, secret="other-secret").status_code == 401


def test_message_goes_to_n8n_and_reply_is_sent(post_signed, fake_n8n, gateway, client):
    resp = post_signed(load("text-message.json"))
    assert resp.status_code == 200
    assert resp.json() == {"accepted": 1}

    assert len(fake_n8n.calls) == 1
    call = fake_n8n.calls[0]
    assert call["token"] == "n8n-token"
    assert call["event"]["message_id"] == "wamid.DEMO0001"
    assert call["event"]["name"] == "Cliente Demo"
    assert call["event"]["text"] == "pedido 2 pão de queijo"

    outbox = client.get("/outbox").json()
    assert outbox == [
        {
            "messaging_product": "whatsapp",
            "to": "5511999990000",
            "type": "text",
            "text": {"preview_url": False, "body": "eco: pedido 2 pão de queijo"},
        }
    ]
    assert gateway.stats["replied"] == 1


def test_redelivered_message_is_processed_once(post_signed, fake_n8n, gateway):
    payload = load("text-message.json")
    post_signed(payload)
    again = post_signed(payload)
    assert again.json() == {"accepted": 0}
    assert len(fake_n8n.calls) == 1
    assert gateway.stats["duplicates"] == 1


def test_status_callbacks_are_ignored(post_signed, fake_n8n):
    resp = post_signed(load("status-callback.json"))
    assert resp.json() == {"accepted": 0}
    assert fake_n8n.calls == []


def test_invalid_json_with_valid_signature(post_signed):
    assert post_signed(b"{not json").status_code == 400


def test_n8n_outage_is_retried_then_counted(post_signed, fake_n8n, gateway):
    fake_n8n.fail_times = 2  # two 502s, then success
    post_signed(load("text-message.json"))
    assert len(fake_n8n.calls) == 1
    assert gateway.stats["replied"] == 1

    fake_n8n.fail_times = 99
    payload = load("text-message.json")
    payload["entry"][0]["changes"][0]["value"]["messages"][0]["id"] = "wamid.DEMO0002"
    post_signed(payload)
    assert gateway.stats["failed"] == 1


def test_health(client):
    body = client.get("/health").json()
    assert body["status"] == "ok" and body["send_mode"] == "dry_run"
