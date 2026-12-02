"""Turns the nested WhatsApp Cloud API payload into flat inbound events."""

from pydantic import BaseModel


class InboundMessage(BaseModel):
    message_id: str
    wa_id: str
    name: str | None = None
    type: str
    text: str | None = None
    button_id: str | None = None
    timestamp: int | None = None
    phone_number_id: str | None = None


def extract_messages(payload: dict) -> list[InboundMessage]:
    """Return user messages; status callbacks (sent, delivered, read) are ignored."""
    if payload.get("object") != "whatsapp_business_account":
        return []

    out: list[InboundMessage] = []
    for entry in payload.get("entry") or []:
        for change in entry.get("changes") or []:
            if change.get("field") != "messages":
                continue
            value = change.get("value") or {}
            phone_number_id = (value.get("metadata") or {}).get("phone_number_id")
            names = {
                c.get("wa_id"): (c.get("profile") or {}).get("name")
                for c in value.get("contacts") or []
            }
            for msg in value.get("messages") or []:
                kind = msg.get("type", "unknown")
                text, button_id = None, None
                if kind == "text":
                    text = (msg.get("text") or {}).get("body")
                elif kind == "button":
                    text = (msg.get("button") or {}).get("text")
                    button_id = (msg.get("button") or {}).get("payload")
                elif kind == "interactive":
                    inter = msg.get("interactive") or {}
                    reply = inter.get("button_reply") or inter.get("list_reply") or {}
                    text, button_id = reply.get("title"), reply.get("id")

                ts = msg.get("timestamp")
                out.append(
                    InboundMessage(
                        message_id=msg["id"],
                        wa_id=msg["from"],
                        name=names.get(msg["from"]),
                        type=kind,
                        text=text,
                        button_id=button_id,
                        timestamp=int(ts) if ts and str(ts).isdigit() else None,
                        phone_number_id=phone_number_id,
                    )
                )
    return out
