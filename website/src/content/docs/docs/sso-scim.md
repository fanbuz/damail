---
title: Single sign-on (OIDC) and provisioning (SCIM)
description: Connect a standard identity provider to DaMail using OIDC and SCIM 2.0.
---

DaMail is an OpenID Connect relying party (RP). Your organization’s identity provider (IdP) authenticates users. This is separate from mailbox OAuth and the OAuth server used by MCP clients.

Administrators configure everything in **Settings → Single sign-on** and **User provisioning (SCIM)**. No new environment variables are needed. Client secrets are encrypted with the existing `MASTER_KEY`. DaMail discards IdP tokens after processing sign-in. SCIM tokens are shown once and only their SHA-256 hashes are stored. Without an enabled provider, password sign-in keeps working as before.

## Emergency access

DaMail supports multiple administrators. Break-glass administrators count toward the last-active-administrator safeguard. Emergency access has two layers:

- **Server CLI recovery** is always available, without a protected account or a working identity provider. A server operator can create or recover an administrator.
- **Break-glass protection** is optional. It prevents identity provisioning and other web administrators from disabling, demoting, deleting or resetting the account's password. Protected accounts use local passwords even when member password sign-in is disabled. Existing SSO bindings are retained, but SSO sign-in, identity binding changes and SCIM writes are rejected while protected; enabling protection ends existing browser sessions.

Run on the server from the directory containing the official Compose file:

```sh
docker compose exec app node dist/index.js admin list
docker compose exec app node dist/index.js admin recover rescue-admin
docker compose exec app node dist/index.js admin protect rescue-admin
docker compose exec app node dist/index.js admin unprotect rescue-admin
```

`list` shows administrator usernames, disabled status, protection and SSO binding status. `recover` promotes and enables an existing account, or creates an administrator. It generates a strong temporary password and displays it once in the current terminal; passwords cannot be supplied as arguments. Old sessions become invalid, and sign-in requires a password change. API keys and OAuth grants are revoked by default. To retain them explicitly:

```sh
docker compose exec app node dist/index.js admin recover rescue-admin --keep-credentials
```

Retained credentials cannot be used until the password is changed. Recovery preserves the existing protection setting. Account operations and list requests are audited with actor `cli` once the database is available. The CLI only runs database migrations and account operations; it does not start HTTP or mailbox synchronization. The running DaMail server automatically restarts enabled mailboxes after recovery or re-enabling an account in Settings. For accounts without break-glass protection, SSO sign-in with a bound identity becomes available after the temporary password is changed.

In **Settings → Members**, each administrator can enable or remove protection on their own account by confirming their current local password. Use `admin recover` first for an SSO-only account. Server operators can enable or remove protection with `admin protect` and `admin unprotect`.

Keep **1–2 break-glass administrators**, avoid daily use, and store their final passwords offline. Each administrator should subscribe to **Break-glass administrator sign-in** in notification channels. Successful logins send a security event to subscribed channels; both successful and failed attempts write an `auth.break_glass_login` audit record. Check delivery history for notification outcomes.

DaMail does not ship a preset account with a default password: shared default credentials can be forgotten or guessed and become an attack path common to every installation. Operators create recovery accounts as needed and retain their own passwords. No new environment variables are required. Existing sign-in and single-user behavior remain unchanged when no account is protected.


## Addresses and configuration

Use the public DaMail address already configured through `PUBLIC_URL`. For a provider whose URL identifier is `company`:

| Purpose | Address |
| --- | --- |
| Callback / redirect URI | `https://mail.example.com/api/auth/sso/company/callback` |
| Back-channel logout | `https://mail.example.com/api/auth/sso/company/backchannel-logout` |
| Post-logout redirect URI | `https://mail.example.com/` |
| SCIM base URL | `https://mail.example.com/scim/v2` |

The settings page displays the callback and logout addresses with copy buttons. Register exact URLs at the IdP. Changing the URL identifier changes these URLs. **Test connection** fetches discovery and JWKS; it does not authenticate the client or verify its secret. Finish with an actual sign-in using a test member before enabling the password restriction.

Discovery comes from `<issuer>/.well-known/openid-configuration`. The discovery issuer must match exactly, including any trailing slash. DaMail uses Authorization Code with PKCE S256, state and nonce. Client authentication supports `client_secret_basic` and `client_secret_post`; a public client can omit the secret. Signed ID tokens must use RS256, ES256 or PS256. Unsigned and HMAC tokens are rejected. Discovery/JWKS cache for five minutes; an unknown key ID triggers a JWKS refresh.

Only administrators can configure identity endpoints. Requests use DaMail's bounded HTTP client and explicitly permit private networks, so an internal Keycloak/Authentik deployment is reachable. HTTPS is required except for local/private IP addresses, single-label service names and `.local` hostnames. HTTPS private DNS names work normally. Requests do not follow redirects. This setting grants the configured provider access to internal HTTP endpoints; use only a trusted IdP.

## Scopes, claims and roles

Request `openid profile email`. Map the username, email, display name and groups claim names in settings; defaults are `preferred_username`, `email`, `name`, `groups`. Dot-separated nested names, such as `realm_access.roles`, are supported. An exact claim name takes precedence over a nested path. `sub` always comes from the validated ID token and is not configurable.

If needed, DaMail obtains missing profile claims from UserInfo and requires its `sub` to equal the ID token subject. ID token claims take precedence. Verified email is required by default: the claim must be the boolean `email_verified: true`. Providers that do not supply this claim require an explicit administrator decision to turn that requirement off. Email domain restrictions require a verified email and match exact domains on every sign-in and binding.

JIT creates members by default. A configured default role applies only to new JIT users. When administrator groups are configured, matching groups grant `admin` and nonmatching users become `member` on each SSO login. Empty administrator groups leave existing roles unchanged. A login that would demote the last active administrator is rejected. Linking an identity to a logged-in account does not change its role.

**Disable password sign-in for members** affects both normal login and MCP OAuth password login. Administrators retain password login for recovery. Keep an existing local administrator with a known password for emergency access.

For accounts with password sign-in enabled, an administrator can [reset a member’s password](/docs/teams/#reset-a-members-password). Reset invalidates existing sessions, API keys and AI authorizations. First-time and reset passwords have to be changed after sign-in. SSO-only accounts created by SCIM or JIT recover access through the IdP.

## Account matching and binding

Matching uses `(provider, sub)`. **A matching email never automatically links an existing local account.** Email addresses can be reassigned or incorrectly asserted by an identity source, so email-based linking could let someone take over another account.

- Existing users can open **Account settings → SSO identities**, choose a provider and authenticate there to link it.
- Administrators can pre-bind an exact subject on the **Members** page.
- JIT creates a separate account if no identity matches. Case-insensitive username collisions and reserved names receive a suffix. The account has an unusable random password marker.
- Unlinking requires a remaining usable password or another enabled identity. Unlinking revokes prior sessions and blocks JIT from reusing that subject. An administrator can explicitly bind it again. Deleting a provider checks for a remaining login method for all affected users.
- Once a provider has bound identities or issued SCIM tokens, its issuer and Client ID are fixed. Create a new provider for a different identity namespace.

## JIT or SCIM

Choose **JIT** for accounts created when someone first signs in. Choose **SCIM** when your HR system or identity provider must provision accounts in advance and disable departing employees promptly. Both can coexist, but for centrally controlled membership leave JIT off.

Create a SCIM token with a provider assignment. Send `Authorization: Bearer <token>` and `Content-Type: application/scim+json`. Tokens see only users provisioned for that provider, including when rotated. They cannot adopt local accounts by username or email, change administrator roles, or manage another provider's users. Revoking a token immediately blocks subsequent requests.

The minimum supported subset is:

| Resource | Operations |
| --- | --- |
| `ServiceProviderConfig`, `ResourceTypes`, `Schemas` | GET |
| `Users` | GET list, POST |
| `Users/{id}` | GET, PUT, PATCH, DELETE |

List filters support `userName eq "alice"` (case-insensitive) and `externalId eq "staff-42"`. Pagination uses one-based `startIndex` and `count`, capped at 200; `count=0` returns only the total. PATCH supports add/replace/remove for supported profile fields, replace `active`, `userName`, `name`, `emails`, object values without a path, and paths such as `name.givenName` or `emails[type eq "work"].value`. Entra-style string booleans and case-insensitive operation names are accepted. Groups, bulk, sorting, ETags and password changes are not implemented. Groups return 501 and are not advertised.

To match a pre-provisioned account at its first SSO login, include the exact OIDC subject in this extension (or pre-bind it as an administrator):

```json
{
  "schemas": [
    "urn:ietf:params:scim:schemas:core:2.0:User",
    "urn:damail:params:scim:schemas:extension:oidc:2.0:User"
  ],
  "userName": "alice",
  "externalId": "staff-42",
  "active": true,
  "emails": [{ "value": "alice@example.com", "primary": true }],
  "urn:damail:params:scim:schemas:extension:oidc:2.0:User": {
    "subject": "the-exact-oidc-sub-for-this-client"
  }
}
```

`externalId` is stored independently and is never assumed to be a subject. The extension is scoped to the provider assigned to the token. A bound subject is immutable through SCIM; use identity management for corrections.

### SCIM curl examples

Run in Bash with a dedicated test token. Set the base URL to the value displayed under **Settings → User provisioning (SCIM)**. The header is passed on stdin so the token stays out of command arguments.

```bash
set -euo pipefail
set +x
SCIM_BASE=https://mail.example.com/scim/v2
read -rsp 'SCIM token: ' SCIM_TOKEN
printf '\n'
scim() {
  curl --disable --silent --show-error --fail-with-body \
    --header @- --header 'Content-Type: application/scim+json' \
    --write-out '\nHTTP %{http_code}\n' "$@" <<< "Authorization: Bearer $SCIM_TOKEN"
}

scim --request POST "$SCIM_BASE/Users" --data-binary '{
  "schemas": ["urn:ietf:params:scim:schemas:core:2.0:User"],
  "userName": "scim-test-alice", "externalId": "scim-test-42", "active": true
}'

scim --get "$SCIM_BASE/Users" --data-urlencode 'filter=userName eq "scim-test-alice"'

read -rp 'User id from POST or GET: ' SCIM_USER_ID
scim --request PATCH "$SCIM_BASE/Users/$SCIM_USER_ID" --data-binary '{
  "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
  "Operations": [{"op": "replace", "path": "active", "value": false}]
}'
unset SCIM_TOKEN
```

POST returns `201` and a User with a string `id`. The filtered GET returns `200` with `totalResults: 1` and that User in `Resources`. PATCH returns `200` and `active: false`. Include the OIDC subject extension above if the user needs to sign in through SSO.

On `401`, check the token and base URL. On `409` with `scimType: "uniqueness"`, look up the user before retrying creation. On `404`, check that the ID belongs to a user provisioned by the token’s provider. SCIM error JSON contains a string `status`, a `detail` and an optional `scimType`.

## Disable, delete and logout

`active=false` sets `disabled_at`, invalidates browser sessions, blocks API keys and OAuth access, revokes OAuth grants, and stops mailbox synchronization. Mail stays in the database. Re-enabling a user permits new sign-in; revoked browser sessions and OAuth grants do not revive. Existing API keys become usable again after re-enabling, following the member-management model.

DELETE also disables by default. **SCIM DELETE permanently deletes users**, an instance setting disabled by default, opts into physical removal of the user and their mail, identities and related data. The last active administrator cannot be disabled or deleted in either mode.

For RP-initiated logout, an SSO session offers an optional platform logout when discovery provides `end_session_endpoint`. Local logout always revokes DaMail sessions. Register the post-logout URI at the IdP. DaMail uses `client_id` for the redirect. Check that your IdP accepts this flow and prompts for confirmation.

Back-channel logout accepts a signed `logout_token` with the expected issuer and audience, a recent `iat`, a valid `exp`, a unique `jti`, the standard logout event, and `sub` or `sid`. Tokens with a nonce or a reused `jti` are rejected. DaMail signs out the matching sessions from that identity provider. A `sid` scopes the request to one IdP session. Password sessions and sessions from other identity providers continue to work.

## Keycloak example

Create an OpenID Connect client in the intended realm. Enable the authorization-code flow and client authentication, require PKCE S256, and register the exact callback and post-logout URIs. Copy the realm issuer, client ID and secret to DaMail. Add a groups mapper if group-based roles are needed and configure the client's Backchannel Logout URL. Ensure email verification is actually completed before requiring verified email in DaMail. See the [Keycloak administration guide](https://www.keycloak.org/docs/latest/server_admin/).

For example, an issuer can be `https://identity.example.com/realms/company`; group paths must match the exact values emitted by that realm. SCIM provisioning requires a separate SCIM-capable provisioning service or adapter that submits the same subject Keycloak issues to this client.

## Microsoft Entra ID example

Register a single-tenant web application, add the DaMail callback URI and create a client secret. Configure issuer `https://login.microsoftonline.com/<tenant-id>/v2.0` and the Application (client) ID. Avoid `common`/`organizations` because DaMail requires an exact issuer. Request `openid profile email` and configure the claims your tenant emits. See [Microsoft's OIDC reference](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc).

Inspect an actual ID token before enabling email or group rules. If the tenant does not emit `email_verified`, either supply a trusted verified-email assertion through an identity broker or explicitly turn off the requirement for this provider. Use group object IDs when those are the values returned. Group overage responses are not resolved through Microsoft Graph; provide a complete groups claim, or keep group role synchronization off.

For provisioning, use an enterprise application's SCIM configuration, set Tenant URL to the SCIM base URL and Secret Token to the generated token. Map the supported user attributes and disable group provisioning. See [Microsoft's SCIM setup guide](https://learn.microsoft.com/en-us/entra/identity/app-provisioning/use-scim-to-provision-users-and-groups) and [attribute mappings](https://learn.microsoft.com/en-us/entra/identity/app-provisioning/customize-application-attributes).

**Do not map Entra `objectId`/`oid` to the OIDC subject extension unless it is actually the `sub` issued for this client.** Obtain the exact subject through a trusted integration/broker, or have an administrator pre-bind it. SCIM alone cannot infer an application's pairwise subject from an email or directory object ID. Without a subject binding, keep JIT off to avoid creating a separate JIT account.

## Identity provider integration checklist

1. Publish an exact issuer, discovery and JWKS. Use RS256, ES256 or PS256; overlap old/new keys during rotation.
2. Register the callback and logout URLs. Support authorization code, PKCE S256, nonce and state. Return stable client-specific `sub`, correct audience, `iat` and `exp`.
3. Supply the configured profile claims. Include verified email and full groups when those policies are enabled. UserInfo must use the same subject.
4. Decide whether JIT, SCIM or both own account creation. Give SCIM a dedicated, rotatable provider-scoped token.
5. Map employee identifiers to `externalId`; separately supply the exact OIDC subject extension. Never use email to infer identity.
6. Exercise create, lookup, rename, profile patch, disable, re-enable and delete against a test member. Confirm disabled users lose access and mailbox synchronization stops.
7. Configure signed back-channel logout, verify replay rejection and optionally expose RP-initiated logout.
8. Keep a local password administrator for recovery. Verify no-provider behavior before enabling SSO-only member login.

Protocol references: [OIDC Core](https://openid.net/specs/openid-connect-core-1_0.html), [OIDC Back-Channel Logout](https://openid.net/specs/openid-connect-backchannel-1_0.html), [SCIM protocol](https://www.rfc-editor.org/rfc/rfc7644).
