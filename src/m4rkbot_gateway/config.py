from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="M4RKBOT_", env_file=".env", extra="ignore")

    # Webhook verification (Meta app dashboard) and payload signature (App Secret)
    verify_token: str = "change-me"
    app_secret: str = "change-me"

    # n8n workflow webhook and the shared header token that protects it
    n8n_webhook_url: str = "http://localhost:5678/webhook/m4rkbot/inbound"
    n8n_token: str = "change-me"
    n8n_timeout_s: float = 15.0
    n8n_retries: int = 3

    # Outbound messages: dry_run keeps them in memory (GET /outbox); cloud_api sends them
    send_mode: Literal["dry_run", "cloud_api"] = "dry_run"
    whatsapp_token: str = ""
    phone_number_id: str = ""
    graph_api_version: str = "v21.0"

    dedupe_ttl_s: int = 24 * 3600


@lru_cache
def get_settings() -> Settings:
    return Settings()
