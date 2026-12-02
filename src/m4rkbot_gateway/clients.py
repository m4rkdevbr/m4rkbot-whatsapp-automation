"""Outbound calls: the n8n workflow and the WhatsApp Cloud API."""

import logging
import time

import httpx

from .config import Settings

log = logging.getLogger("m4rkbot")


class N8nError(RuntimeError):
    pass


class N8nClient:
    def __init__(self, settings: Settings, http: httpx.Client | None = None, sleep=time.sleep):
        self._s = settings
        self._http = http or httpx.Client(timeout=settings.n8n_timeout_s)
        self._sleep = sleep

    def process(self, event: dict) -> dict:
        """Post one event to the workflow; retry on network errors and 5xx with backoff."""
        last: Exception | None = None
        for attempt in range(1, self._s.n8n_retries + 1):
            try:
                resp = self._http.post(
                    self._s.n8n_webhook_url,
                    json=event,
                    headers={"X-M4rkBot-Token": self._s.n8n_token},
                )
                if resp.status_code < 500:
                    resp.raise_for_status()
                    return resp.json()
                last = N8nError(f"n8n answered {resp.status_code}")
            except httpx.TransportError as exc:
                last = exc
            except httpx.HTTPStatusError as exc:  # 4xx: retrying won't help
                raise N8nError(str(exc)) from exc
            if attempt < self._s.n8n_retries:
                self._sleep(0.5 * 2 ** (attempt - 1))
        raise N8nError(f"n8n unavailable after {self._s.n8n_retries} attempts: {last}")


class WhatsAppSender:
    def __init__(self, settings: Settings, http: httpx.Client | None = None):
        self._s = settings
        self._http = http or httpx.Client(timeout=10)
        self.outbox: list[dict] = []

    def send_text(self, to: str, body: str) -> None:
        message = {
            "messaging_product": "whatsapp",
            "to": to,
            "type": "text",
            "text": {"preview_url": False, "body": body[:4096]},
        }
        if self._s.send_mode == "dry_run":
            self.outbox.append(message)
            log.info("dry-run reply to %s: %s", to, body)
            return
        url = (
            f"https://graph.facebook.com/{self._s.graph_api_version}/"
            f"{self._s.phone_number_id}/messages"
        )
        resp = self._http.post(
            url, json=message, headers={"Authorization": f"Bearer {self._s.whatsapp_token}"}
        )
        resp.raise_for_status()
