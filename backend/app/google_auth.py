"""Google credential exchange. Application sessions still come from app.auth."""

from dataclasses import dataclass
from hashlib import sha256
from hmac import digest
from secrets import token_urlsafe
from threading import Lock
from time import monotonic, time
from typing import Literal
from uuid import UUID

import jwt
from cachecontrol import CacheControl
from cachecontrol.cache import DictCache
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from google.auth.exceptions import GoogleAuthError, TransportError
from google.auth.transport.requests import Request as GoogleRequest
from google.oauth2.id_token import verify_oauth2_token
from pydantic import BaseModel, Field, SecretStr, StrictBool, validate_email
from requests import Session as HTTPSession
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from .auth import AuthResponse, issue_tokens, password_hasher, store, user_response
from .config import get_settings
from .db.models import User, UserGoogleIdentity, UserProfile
from .db.session import get_db

PROOF_SECONDS = 300
PROOF_PURPOSE = "velnora:google-link:v1"
KEY_CACHE = DictCache()


class GoogleAuthRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def handle(request: Request):
            try:
                response = await handler(request)
            except RequestValidationError:
                # FastAPI's default validation response may include the submitted credential.
                raise HTTPException(422, "Invalid Google authentication request", headers={"Cache-Control": "no-store"}) from None
            except SQLAlchemyError:
                # SQLAlchemy exceptions can include bound values, including a Google subject.
                raise HTTPException(503, "Google authentication is temporarily unavailable", headers={"Cache-Control": "no-store"}) from None
            except HTTPException as exc:
                exc.headers = {**(exc.headers or {}), "Cache-Control": "no-store"}
                raise
            response.headers["Cache-Control"] = "no-store"
            return response

        return handle


router = APIRouter(prefix="/api/v1/auth/google", route_class=GoogleAuthRoute, tags=["authentication"])


class RateLimiter:
    """Bounded per-worker fixed windows. Only fingerprints and counters live in memory."""

    def __init__(self):
        self.lock = Lock()
        self.buckets: dict[tuple[str, bytes], tuple[float, int]] = {}
        self.next_cleanup = 0.0

    def check(self, scope: str, value: str, limit: int, window: int) -> None:
        key = (scope, sha256(value.encode()).digest())
        with self.lock:
            now = monotonic()
            if now >= self.next_cleanup:
                self.buckets = {k: v for k, v in self.buckets.items() if v[0] > now}
                self.next_cleanup = now + 30
            expires, count = self.buckets.get(key, (0.0, 0))
            if expires <= now:
                expires, count = now + window, 0
            if count >= limit or (key not in self.buckets and len(self.buckets) >= 10_000):
                raise HTTPException(429, "Too many authentication attempts", headers={"Retry-After": str(max(1, int(expires - now) + 1))})
            self.buckets[key] = (expires, count + 1)


limiter = RateLimiter()


class GoogleCredential(BaseModel):
    id_token: SecretStr = Field(min_length=1, max_length=8192)


class GoogleRegistration(GoogleCredential):
    full_name: str = Field(min_length=1, max_length=120)
    terms_accepted: StrictBool


class GoogleLink(BaseModel):
    linking_proof: SecretStr = Field(min_length=1, max_length=4096)
    password: SecretStr = Field(min_length=1, max_length=128)


class RegistrationRequired(BaseModel):
    status: Literal["registration_required"] = "registration_required"
    email: str
    suggested_name: str


class LinkingRequired(BaseModel):
    status: Literal["linking_required"] = "linking_required"
    email: str
    linking_proof: str
    expires_in: int


@dataclass(frozen=True)
class GoogleIdentity:
    subject: str
    email: str
    name: str
    expires_at: int


def google_audience(request: Request) -> str:
    audience = get_settings().google_web_client_id
    if not audience:
        raise HTTPException(503, "Google authentication is unavailable")
    limiter.check("ip", request.client.host if request.client else "unknown", limit=30, window=60)
    return audience


class GoogleKeyRequest(GoogleRequest):
    def __call__(self, url, method="GET", body=None, headers=None, timeout=5, **kwargs):
        return super().__call__(url, method, body, headers, timeout=5, **kwargs)


def valid_subject(subject: object) -> bool:
    return isinstance(subject, str) and 0 < len(subject) <= 255 and subject.isascii() and subject.isprintable() and " " not in subject


def verify_google_identity(token: str, audience: str) -> GoogleIdentity:
    try:
        with CacheControl(HTTPSession(), cache=KEY_CACHE) as session:
            claims = verify_oauth2_token(token, GoogleKeyRequest(session=session), audience)
        subject = claims.get("sub")
        expiry = claims.get("exp")
        if not valid_subject(subject) or type(expiry) is not int or expiry <= time():
            raise ValueError("Invalid claims")
        if claims.get("email_verified") is not True or not isinstance(claims.get("email"), str):
            raise HTTPException(401, "Google couldn't verify this email")
        _, email = validate_email(claims["email"])
        if len(email) > 255:
            raise ValueError("Invalid email")
        name = claims.get("name")
        return GoogleIdentity(subject, email.lower(), name.replace("\x00", "").strip()[:120] if isinstance(name, str) else "", expiry)
    except TransportError:
        raise HTTPException(503, "Google verification is temporarily unavailable") from None
    except (ValueError, TypeError, GoogleAuthError):
        raise HTTPException(401, "Invalid or expired Google credential") from None


def proof_key(audience: str) -> bytes:
    purpose = f"{PROOF_PURPOSE}:{audience}"
    return digest(get_settings().jwt_secret_key.encode(), purpose.encode(), "sha256")


def make_linking_proof(user: User, identity: GoogleIdentity, audience: str) -> LinkingRequired:
    now = int(time())
    expiry = min(identity.expires_at, now + PROOF_SECONDS)
    if expiry <= now:
        raise HTTPException(401, "Invalid or expired Google credential")
    proof = jwt.encode(
        {"sub": str(user.id), "google_sub": identity.subject, "email": identity.email,
         "iat": now, "exp": expiry, "aud": PROOF_PURPOSE, "jti": token_urlsafe(16)},
        proof_key(audience), algorithm="HS256",
    )
    return LinkingRequired(email=user.email, linking_proof=proof, expires_in=expiry - now)


def read_linking_proof(proof: str, audience: str) -> tuple[UUID, str, str, int]:
    try:
        claims = jwt.decode(
            proof, proof_key(audience), algorithms=["HS256"], audience=PROOF_PURPOSE,
            options={"require": ["sub", "google_sub", "email", "iat", "exp", "jti"]},
        )
        if not valid_subject(claims["google_sub"]) or not isinstance(claims["email"], str) or type(claims["exp"]) is not int:
            raise ValueError("Invalid proof")
        return UUID(claims["sub"]), claims["google_sub"], claims["email"], claims["exp"]
    except (jwt.InvalidTokenError, ValueError, TypeError):
        raise HTTPException(401, "Invalid or expired linking proof") from None


def account_conflict() -> HTTPException:
    return HTTPException(409, "Google account cannot be linked or created for this request")


def require_active(user: User | None) -> User:
    if user is None or user.account_status != "active":
        raise HTTPException(403, "Account is unavailable")
    return user


def linked_account(db: Session, subject: str) -> User | None:
    link = db.get(UserGoogleIdentity, subject)
    if link is None:
        return None
    return require_active(db.get(User, link.user_id, with_for_update=True))


def has_link(db: Session, user: User) -> bool:
    return db.scalar(select(UserGoogleIdentity.google_sub).where(UserGoogleIdentity.user_id == user.id)) is not None


def complete_session(db: Session, user: User) -> AuthResponse:
    access, refresh = issue_tokens(user, db=db, commit=False)
    result = AuthResponse(user=user_response(user), access_token=access, refresh_token=refresh)
    db.commit()
    return result


@router.post("")
def google_sign_in(
    payload: GoogleCredential, audience: str = Depends(google_audience), db: Session = Depends(get_db),
) -> AuthResponse | RegistrationRequired | LinkingRequired:
    identity = verify_google_identity(payload.id_token.get_secret_value(), audience)
    user = linked_account(db, identity.subject)
    if user is not None:
        return complete_session(db, user)
    existing = db.scalar(select(User).where(User.email == identity.email))
    if existing is None:
        return RegistrationRequired(email=identity.email, suggested_name=identity.name)
    require_active(existing)
    if has_link(db, existing):
        raise account_conflict()
    return make_linking_proof(existing, identity, audience)


@router.post("/register")
def google_register(
    payload: GoogleRegistration, audience: str = Depends(google_audience), db: Session = Depends(get_db),
) -> AuthResponse:
    name = payload.full_name.strip()
    if not payload.terms_accepted or not name or "\x00" in name:
        raise HTTPException(400, "Terms acceptance and a confirmed name are required")
    identity = verify_google_identity(payload.id_token.get_secret_value(), audience)
    user = linked_account(db, identity.subject)
    if user is not None:
        # A retry after a committed registration signs in to the same UUID.
        return complete_session(db, user)
    if db.scalar(select(User.id).where(User.email == identity.email)) is not None:
        raise account_conflict()
    user = User(email=identity.email, password_hash=password_hasher.hash(token_urlsafe(48)), account_status="active")
    user.profile = UserProfile(full_name=name, currency="INR", theme="system")
    db.add(user)
    try:
        db.flush()
        db.add(UserGoogleIdentity(google_sub=identity.subject, user_id=user.id))
        return complete_session(db, user)
    except IntegrityError:
        db.rollback()
        # A competing registration may have completed. Only the verified subject can sign in here.
        winner = linked_account(db, identity.subject)
        if winner is not None:
            return complete_session(db, winner)
        raise account_conflict() from None


@router.post("/link")
def google_link(
    payload: GoogleLink, audience: str = Depends(google_audience), db: Session = Depends(get_db),
) -> AuthResponse:
    user_id, subject, email, expires = read_linking_proof(payload.linking_proof.get_secret_value(), audience)
    limiter.check("password", str(user_id), limit=8, window=300)
    user = require_active(db.get(User, user_id, with_for_update=True))
    if user.email != email or has_link(db, user) or db.get(UserGoogleIdentity, subject) is not None:
        raise account_conflict()
    authenticated = store.authenticate(user.email, payload.password.get_secret_value(), db=db)
    if authenticated is None or authenticated.id != user_id:
        raise HTTPException(401, "Invalid email or password")
    if expires <= time():
        raise HTTPException(401, "Invalid or expired linking proof")
    # The inserted identity is the durable redemption marker. Its unique keys
    # serialize redemption across workers and prevent any replay from issuing a session.
    db.add(UserGoogleIdentity(google_sub=subject, user_id=user_id))
    try:
        return complete_session(db, user)
    except IntegrityError:
        db.rollback()
        raise account_conflict() from None
