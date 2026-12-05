from datetime import timedelta
import hmac
import os
from pathlib import Path
import re
import secrets
import unicodedata

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from livekit.api import AccessToken, VideoGrants
from pydantic import BaseModel

# backend/.env dosyasını çalışma dizininden bağımsız olarak yükle
load_dotenv(Path(__file__).resolve().parent / ".env")

app = FastAPI(title="Sesli Sohbet Token Sunucusu")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_TURKISH_CHAR_MAP = str.maketrans(
    {
        "ç": "c",
        "Ç": "c",
        "ğ": "g",
        "Ğ": "g",
        "ı": "i",
        "I": "i",
        "İ": "i",
        "ö": "o",
        "Ö": "o",
        "ş": "s",
        "Ş": "s",
        "ü": "u",
        "Ü": "u",
    }
)


class TokenRequest(BaseModel):
    username: str
    password: str
    room: str = "ana-oda"


class TokenResponse(BaseModel):
    token: str
    url: str
    room: str
    identity: str


def _slugify(value: str) -> str:
    normalized = value.translate(_TURKISH_CHAR_MAP)
    normalized = (
        unicodedata.normalize("NFKD", normalized)
        .encode("ascii", "ignore")
        .decode("ascii")
        .lower()
    )
    slug = re.sub(r"[^a-z0-9]+", "-", normalized).strip("-")
    return slug or "user"


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/token", response_model=TokenResponse)
def create_token(payload: TokenRequest) -> TokenResponse:
    username = payload.username.strip()
    if not (2 <= len(username) <= 24):
        raise HTTPException(
            status_code=400,
            detail="Kullanıcı adı 2-24 karakter olmalıdır.",
        )

    room_password = os.getenv("ROOM_PASSWORD", "")
    if not room_password:
        raise HTTPException(
            status_code=500,
            detail="Sunucu yapılandırması eksik: ROOM_PASSWORD tanımlı değil.",
        )

    if not hmac.compare_digest(
        payload.password.encode("utf-8"),
        room_password.encode("utf-8"),
    ):
        raise HTTPException(
            status_code=401,
            detail="Oda şifresi hatalı.",
        )

    livekit_url = os.getenv("LIVEKIT_URL", "").strip()
    livekit_api_key = os.getenv("LIVEKIT_API_KEY", "").strip()
    livekit_api_secret = os.getenv("LIVEKIT_API_SECRET", "").strip()
    if not livekit_url or not livekit_api_key or not livekit_api_secret:
        raise HTTPException(
            status_code=500,
            detail="Sunucu yapılandırması eksik: LiveKit ortam değişkenleri tanımlı değil.",
        )

    room = payload.room.strip() or "ana-oda"
    identity = f"{_slugify(username)}-{secrets.token_hex(2)}"

    jwt_token = (
        AccessToken(livekit_api_key, livekit_api_secret)
        .with_identity(identity)
        .with_name(username)
        .with_grants(
            VideoGrants(
                room_join=True,
                room=room,
                can_publish=True,
                can_subscribe=True,
                can_publish_data=True,
            )
        )
        .with_ttl(timedelta(hours=12))
        .to_jwt()
    )

    return TokenResponse(
        token=jwt_token,
        url=livekit_url,
        room=room,
        identity=identity,
    )
