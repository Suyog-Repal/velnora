import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from threading import Barrier
from time import time
from types import SimpleNamespace
from uuid import UUID, uuid4

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import HTTPException
from fastapi.testclient import TestClient
from google.auth.exceptions import TransportError
from sqlalchemy import delete, func, select

from . import google_auth as google
from .db.models import RefreshToken, User, UserGoogleIdentity
from .db.session import get_runtime_engine, get_session_factory
from .main import app

URL = "/api/v1/auth/google"
CLIENT_ID = "velnora-test.apps.googleusercontent.com"
PASSWORD = "ExistingPass1"


@pytest.fixture
def client(monkeypatch):
    settings = replace(google.get_settings(), google_web_client_id=CLIENT_ID)
    monkeypatch.setattr(google, "get_settings", lambda: settings)
    monkeypatch.setattr(google, "limiter", google.RateLimiter())
    return TestClient(app)


@pytest.fixture(scope="module")
def signing_key():
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


@pytest.fixture
def google_token(monkeypatch, signing_key):
    public_key = signing_key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode()
    monkeypatch.setattr(
        google.GoogleKeyRequest, "__call__",
        lambda *args, **kwargs: SimpleNamespace(status=200, data=json.dumps({"test": public_key}).encode()),
    )

    def encode(key=signing_key, **updates):
        now = int(time())
        claims = {"iss": "https://accounts.google.com", "aud": CLIENT_ID, "iat": now - 60,
                  "exp": now + 600, "sub": "google-test", "email": "TEST@example.com",
                  "email_verified": True, "name": "Google Name"}
        claims.update(updates)
        return jwt.encode(claims, key, algorithm="RS256", headers={"kid": "test"})

    return encode


@pytest.mark.no_db
def test_verifies_real_signature_and_rejects_invalid_claims(google_token):
    identity = google.verify_google_identity(google_token(), CLIENT_ID)
    assert (identity.subject, identity.email, identity.name) == ("google-test", "test@example.com", "Google Name")
    invalid_claims = [
        {"aud": "wrong"}, {"iss": "https://example.com"}, {"exp": int(time()) - 1},
        {"sub": ""}, {"sub": None}, {"sub": "bad\x00subject"},
        {"email_verified": False}, {"email_verified": "true"}, {"email": "invalid"},
    ]
    invalid_tokens = [google_token(**claims) for claims in invalid_claims]
    invalid_tokens += [google_token(key=rsa.generate_private_key(public_exponent=65537, key_size=2048)), "malformed"]
    for token in invalid_tokens:
        with pytest.raises(HTTPException) as error:
            google.verify_google_identity(token, CLIENT_ID)
        assert error.value.status_code == 401


@pytest.mark.no_db
def test_google_transport_failure_is_generic(monkeypatch):
    def failure(*args, **kwargs):
        raise TransportError("sensitive internal detail")

    monkeypatch.setattr(google, "verify_oauth2_token", failure)
    with pytest.raises(HTTPException) as error:
        google.verify_google_identity("credential", CLIENT_ID)
    assert error.value.status_code == 503
    assert "sensitive" not in error.value.detail


@pytest.mark.no_db
def test_disabled_and_validation_errors_do_not_echo_secrets(client, monkeypatch, caplog):
    password = "private-password" * 12
    invalid = client.post(URL + "/link", json={"linking_proof": "private-proof", "password": password})
    assert invalid.status_code == 422
    assert "private-proof" not in invalid.text + caplog.text
    assert password not in invalid.text + caplog.text
    settings = replace(google.get_settings(), google_web_client_id=None)
    monkeypatch.setattr(google, "get_settings", lambda: settings)
    assert client.post(URL, json={"id_token": "private-token"}).status_code == 503


@pytest.mark.no_db
def test_ip_rate_limit(client):
    for _ in range(30):
        response = client.post(URL + "/register", json={"id_token": "invalid", "full_name": "Name", "terms_accepted": False})
        assert response.status_code == 400
    response = client.post(URL + "/register", json={"id_token": "invalid", "full_name": "Name", "terms_accepted": False})
    assert response.status_code == 429
    assert int(response.headers["Retry-After"]) > 0


@pytest.fixture
def account(google_token, test_database):
    # The repo's test_database fixture refuses production. This adds the externally
    # managed table only on the disposable test database if it is absent there.
    UserGoogleIdentity.__table__.create(get_runtime_engine(), checkfirst=True)
    email = f"google-test-{uuid4()}@example.com"
    subject = uuid4().hex
    yield email, subject, google_token(email=email, sub=subject)
    with get_session_factory()() as db:
        db.execute(delete(User).where(User.email == email))
        db.commit()


def submit_registration(client, token, name="Confirmed name", accepted=True):
    return client.post(URL + "/register", json={"id_token": token, "full_name": name, "terms_accepted": accepted})


def password_register(client, email):
    result = client.post("/api/v1/auth/register", json={
        "email": email, "full_name": "Existing User", "password": PASSWORD, "terms_accepted": True,
    })
    assert result.status_code == 201
    return result.json()


def redeem(client, proof, password=PASSWORD):
    return client.post(URL + "/link", json={"linking_proof": proof, "password": password})


def test_signup_requires_confirmation_then_reuses_uuid_and_session(client, account, google_token):
    email, subject, token = account
    start = client.post(URL, json={"id_token": token})
    assert start.json() == {"status": "registration_required", "email": email, "suggested_name": "Google Name"}
    assert submit_registration(client, token, accepted=False).status_code == 400
    assert submit_registration(client, token, name="  ").status_code == 400
    with get_session_factory()() as db:
        assert db.scalar(select(User.id).where(User.email == email)) is None
    created = submit_registration(client, token)
    assert created.status_code == 200
    assert created.json()["user"]["full_name"] == "Confirmed name"
    assert submit_registration(client, token, name="Other name").json()["user"] == created.json()["user"]
    changed_email_token = google_token(email="changed@example.com", sub=subject, name="Changed name")
    returning = client.post(URL, json={"id_token": changed_email_token})
    assert returning.json()["user"] == created.json()["user"]
    assert returning.headers["Cache-Control"] == "no-store"
    session = returning.json()
    refresh = client.post("/api/v1/auth/refresh", json={"refresh_token": session["refresh_token"]})
    assert refresh.status_code == 200
    assert refresh.json()["user"] == session["user"]
    assert client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD}).status_code == 401


def test_password_link_requires_password_keeps_data_and_rejects_replay(client, account, google_token):
    email, subject, token = account
    original = password_register(client, email)
    headers = {"Authorization": f"Bearer {original['access_token']}"}
    transaction = client.post("/api/v1/transactions", headers=headers, json={
        "amount": "25", "direction": "expense", "counterparty": "Test", "category": "Other Expense",
    })
    assert transaction.status_code == 201
    pending = client.post(URL, json={"id_token": token}).json()
    assert pending["status"] == "linking_required"
    assert "access_token" not in pending
    proof = pending["linking_proof"]
    assert submit_registration(client, token).status_code == 409
    assert redeem(client, proof, "WrongPass1").status_code == 401
    assert redeem(client, original["access_token"]).status_code == 401
    assert client.get("/api/v1/me", headers={"Authorization": f"Bearer {proof}"}).status_code == 401
    with get_session_factory()() as db:
        assert db.get(UserGoogleIdentity, subject) is None

    barrier = Barrier(2)

    def attempt():
        barrier.wait(timeout=10)
        return redeem(client, proof)

    with ThreadPoolExecutor(max_workers=2) as pool:
        attempts = [pool.submit(attempt) for _ in range(2)]
        results = [job.result(timeout=20) for job in attempts]
    assert sorted(result.status_code for result in results) == [200, 409]
    linked = next(result.json() for result in results if result.status_code == 200)
    assert linked["user"] == original["user"]
    new_headers = {"Authorization": f"Bearer {linked['access_token']}"}
    assert client.get(f"/api/v1/transactions/{transaction.json()['id']}", headers=new_headers).status_code == 200
    assert redeem(client, proof).status_code == 409
    with get_session_factory()() as db:
        assert db.scalar(select(func.count()).select_from(RefreshToken).where(
            RefreshToken.user_id == UUID(original["user"]["id"]),
        )) == 2
    assert client.post(URL, json={"id_token": google_token(email=email, sub="wrong-subject")}).status_code == 409
    assert client.post("/api/v1/auth/login", json={"email": email, "password": PASSWORD}).json()["user"] == original["user"]


def test_expiry_inactive_and_account_rate_limit(client, account, monkeypatch):
    email, _, token = account
    original = password_register(client, email)
    proof = client.post(URL, json={"id_token": token}).json()["linking_proof"]
    with monkeypatch.context() as expiry:
        expiry.setattr(google, "time", lambda: time() - google.PROOF_SECONDS - 1)
        expired = client.post(URL, json={"id_token": token}).json()["linking_proof"]
    assert redeem(client, expired).status_code == 401
    for _ in range(8):
        assert redeem(client, proof, "WrongPass1").status_code == 401
    assert redeem(client, proof).status_code == 429
    monkeypatch.setattr(google, "limiter", google.RateLimiter())
    with get_session_factory()() as db:
        user = db.get(User, UUID(original["user"]["id"]))
        user.account_status = "disabled"
        db.commit()
    assert client.post(URL, json={"id_token": token}).status_code == 403
    assert redeem(client, proof).status_code == 403


def test_parallel_registration_commits_only_one_account(client, account, monkeypatch):
    email, subject, token = account
    barrier = Barrier(2)
    password_hash = google.password_hasher.hash

    def synchronized_hash(value):
        result = password_hash(value)
        barrier.wait(timeout=10)
        return result

    monkeypatch.setattr(google, "password_hasher", SimpleNamespace(hash=synchronized_hash))
    with ThreadPoolExecutor(max_workers=2) as pool:
        attempts = [pool.submit(submit_registration, client, token) for _ in range(2)]
        results = [job.result(timeout=20) for job in attempts]
    assert [result.status_code for result in results] == [200, 200]
    users = [result.json()["user"] for result in results]
    assert users[0] == users[1]
    with get_session_factory()() as db:
        assert db.scalar(select(func.count()).select_from(User).where(User.email == email)) == 1
        link = db.get(UserGoogleIdentity, subject)
        assert link.user_id == UUID(users[0]["id"])
        user = db.get(User, link.user_id)
        user.account_status = "disabled"
        db.commit()
    assert client.post(URL, json={"id_token": token}).status_code == 403
