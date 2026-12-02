"""Send signed fake WhatsApp messages to the gateway and print the bot's replies.

Usage: python scripts/simulate.py "oi" "pedido 2 pão de queijo" "status"
Needs the gateway in dry_run mode (the default) and the same M4RKBOT_APP_SECRET.
"""

import hashlib
import hmac
import json
import os
import sys
import time
import uuid

import httpx

GATEWAY = os.environ.get("M4RKBOT_GATEWAY_URL", "http://localhost:8000")
SECRET = os.environ.get("M4RKBOT_APP_SECRET", "change-me")
WA_ID = os.environ.get("M4RKBOT_DEMO_WA_ID", "5511999990000")


def payload(text: str) -> dict:
    return {
        "object": "whatsapp_business_account",
        "entry": [
            {
                "id": "000000000000000",
                "changes": [
                    {
                        "field": "messages",
                        "value": {
                            "messaging_product": "whatsapp",
                            "metadata": {"phone_number_id": "100000000000001"},
                            "contacts": [{"profile": {"name": "Cliente Demo"}, "wa_id": WA_ID}],
                            "messages": [
                                {
                                    "from": WA_ID,
                                    "id": f"wamid.SIM{uuid.uuid4().hex[:16]}",
                                    "timestamp": str(int(time.time())),
                                    "type": "text",
                                    "text": {"body": text},
                                }
                            ],
                        },
                    }
                ],
            }
        ],
    }


def main(texts: list[str]) -> int:
    missing = 0
    with httpx.Client(base_url=GATEWAY, timeout=30) as http:
        for text in texts:
            seen = len(http.get("/outbox").json())
            body = json.dumps(payload(text)).encode()
            sig = "sha256=" + hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()
            started = time.perf_counter()
            http.post(
                "/webhook",
                content=body,
                headers={"Content-Type": "application/json", "X-Hub-Signature-256": sig},
            ).raise_for_status()
            for _ in range(50):
                outbox = http.get("/outbox").json()
                if len(outbox) > seen:
                    break
                time.sleep(0.1)
            elapsed = (time.perf_counter() - started) * 1000
            if len(outbox) > seen:
                reply = outbox[-1]["text"]["body"]
            else:
                reply, missing = "(sem resposta)", missing + 1
            print(f"> {text}\n< {reply}\n  ({elapsed:.0f} ms)\n")
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:] or ["oi", "pedido 2 pão de queijo", "status"]))
