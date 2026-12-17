# Google Sign-In backend

Set `GOOGLE_WEB_CLIENT_ID` to the Google Cloud OAuth **Web application** client ID used by the mobile client when requesting an ID token. It is the expected token audience. An Android OAuth client ID or client secret is unnecessary for this backend setting. With the setting unset, Google routes return HTTP 503 and password authentication remains available. Keep the existing `JWT_SECRET_KEY` stable to preserve current sessions. Linking proofs use a separate key derived from that secret.

Before enabling Google Sign-In, confirm that the existing `public.user_google_identities` table has a nonempty `google_sub varchar(255)` primary key and a unique, non-null `user_id uuid` referencing `users.id` with `ON DELETE CASCADE`. The model maps that table and Alembic autogeneration excludes it. The backend runtime database role needs SELECT and INSERT access to the identity table. The deployment runs no DDL for this table.

## API

Send JSON over HTTPS. Responses use `Cache-Control: no-store`. Keep the Google ID token and linking proof in memory only. The Google ID token cannot authenticate calls to Velnora's other endpoints.

| Endpoint | JSON request | HTTP 200 response |
| --- | --- | --- |
| `POST /api/v1/auth/google` | `{"id_token":"…"}` | Existing Google link returns a Velnora session. A new account returns `{"status":"registration_required","email":"…","suggested_name":"…"}`. An existing password account returns `{"status":"linking_required","email":"…","linking_proof":"…","expires_in":300}`, where the lifetime can be shorter if the Google token expires sooner. |
| `POST /api/v1/auth/google/register` | `{"id_token":"…","full_name":"Confirmed Name","terms_accepted":true}` | Returns a Velnora session. A retry with a valid Google token for a subject that already registered returns a session for that account. |
| `POST /api/v1/auth/google/link` | `{"linking_proof":"…","password":"…"}` | Returns a Velnora session for the existing user after fresh password verification. The user UUID, profile and password remain the same. |

A Velnora session has the existing `{"user":{"id":"…","full_name":"…","email":"…"},"access_token":"…","refresh_token":"…","token_type":"bearer"}` format. Use the existing refresh and logout endpoints.

- **400** means a nonblank name or explicit terms acceptance was not supplied in an otherwise valid request.
- **401** means the credential or proof is invalid or expired, Google could not verify the email, or the password is incorrect.
- **403** means the target account is inactive.
- **409** means the email or identity conflicts with a current account, or the proof was already redeemed. If the reply to a successful link was lost, restart at `POST /api/v1/auth/google` with a fresh Google credential.
- **422** means the request body failed validation. Error responses omit submitted credentials.
- **429** means the caller exceeded the limit. Honor `Retry-After`.
- **503** means Google authentication is disabled or verification or storage is temporarily unavailable.

The linker binds its proof to the verified subject, existing user UUID and normalized email. Incorrect passwords may be retried within the proof lifetime and rate limit. The identity row and newly issued refresh record commit together. The unique identity row is the durable marker that consumes a successful proof across workers. If a future feature adds unlinking, it must invalidate outstanding proofs before removing that marker.

The backend limits Google requests to 30 per minute per client IP and linking password attempts to eight per five minutes per Velnora account. These counters are per worker. For a multi-worker public deployment, enforce shared throttles at the trusted ingress as well. Configure the ASGI server to accept forwarded client IPs only from trusted proxies.

Google ID tokens are bearer credentials until expiry. The verifier checks the Google signature, issuer, audience, expiry, subject and verified email. For the native integration, bind a fresh Google token to the initiating attempt with a server-validated nonce if the chosen adapter supports it. No Google profile photo is imported.

Database integration tests use a disposable PostgreSQL database. The Google test fixture creates the externally managed identity table there if it is absent. Supply a disposable `TEST_DATABASE_URL` with the existing Velnora schema initialized before running the backend tests.
