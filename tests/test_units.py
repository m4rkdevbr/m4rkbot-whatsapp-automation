from conftest import load

from m4rkbot_gateway.dedupe import SeenMessages
from m4rkbot_gateway.normalize import extract_messages
from m4rkbot_gateway.signature import is_valid, sign


def test_signature_roundtrip():
    body = b'{"a":1}'
    header = sign(body, "s3cret")
    assert header.startswith("sha256=")
    assert is_valid(body, header, "s3cret")
    assert not is_valid(body + b" ", header, "s3cret")
    assert not is_valid(body, None, "s3cret")
    assert not is_valid(body, "md5=abc", "s3cret")


def test_extract_text_message():
    [msg] = extract_messages(load("text-message.json"))
    assert msg.message_id == "wamid.DEMO0001"
    assert msg.wa_id == "5511999990000"
    assert msg.name == "Cliente Demo"
    assert msg.type == "text"
    assert msg.text == "pedido 2 pão de queijo"
    assert msg.timestamp == 1764684000
    assert msg.phone_number_id == "100000000000001"


def test_extract_interactive_button_reply():
    payload = load("text-message.json")
    m = payload["entry"][0]["changes"][0]["value"]["messages"][0]
    m.pop("text")
    m["type"] = "interactive"
    m["interactive"] = {"type": "button_reply", "button_reply": {"id": "status", "title": "Status"}}
    [msg] = extract_messages(payload)
    assert msg.button_id == "status" and msg.text == "Status"


def test_extract_ignores_other_objects_and_statuses():
    assert extract_messages({"object": "page"}) == []
    assert extract_messages(load("status-callback.json")) == []


def test_media_message_keeps_type_without_text():
    payload = load("text-message.json")
    m = payload["entry"][0]["changes"][0]["value"]["messages"][0]
    m.pop("text")
    m["type"] = "image"
    [msg] = extract_messages(payload)
    assert msg.type == "image" and msg.text is None


def test_seen_messages_ttl():
    now = [0.0]
    seen = SeenMessages(ttl_s=10, clock=lambda: now[0])
    assert seen.first_time("a")
    assert not seen.first_time("a")
    now[0] = 11
    assert seen.first_time("a")


def test_seen_messages_caps_memory():
    seen = SeenMessages(ttl_s=1000, max_items=2)
    for mid in ("a", "b", "c"):
        assert seen.first_time(mid)
    assert seen.first_time("a")  # evicted as oldest
