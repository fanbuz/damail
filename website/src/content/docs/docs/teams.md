---
title: Teams and multiple users
description: Add team members and understand mailbox ownership, shared settings and capacity.
---

Each person signs in to the same DaMail instance with their own username and manages their own mailboxes.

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

For automation, see the [CLI JSON output and exit codes](/docs/agent-operations/#cli-output-and-exit-codes).

In **Settings → Members**, each administrator can enable or remove protection on their own account by confirming their current local password. Use `admin recover` first for an SSO-only account. Server operators can enable or remove protection with `admin protect` and `admin unprotect`.

Keep **1–2 break-glass administrators**, avoid daily use, and store their final passwords offline. Each administrator should subscribe to **Break-glass administrator sign-in** in notification channels. Successful logins send a security event to subscribed channels; both successful and failed attempts write an `auth.break_glass_login` audit record. Check delivery history for notification outcomes.

DaMail does not ship a preset account with a default password: shared default credentials can be forgotten or guessed and become an attack path common to every installation. Operators create recovery accounts as needed and retain their own passwords. No new environment variables are required. Existing sign-in and single-user behavior remain unchanged when no account is protected.


## Add a member

1. Sign in as an administrator and go to **Settings → Members → Add member**.
2. Enter a username and initial password. Choose **Member** for everyday use, or **Administrator** for someone who will manage the instance.
3. Share the DaMail address and initial credentials with the member. DaMail prompts them to set a new password at first sign-in before [adding their mailboxes](/docs/mailboxes/).

From **Members**, administrators can change roles and enable or disable accounts. Deleting a member permanently removes the member's mailbox data from DaMail. Enter the member's username to confirm. DaMail keeps at least one active administrator and prevents administrators from deleting their own account through **Members**.

## Reset a member’s password

In **Settings → Members**, open the member’s action menu and choose **Reset password**. Share the temporary password securely. The reset immediately signs out every device, ends live connections, and revokes the member’s API keys and AI authorizations. The member must set a new password before using DaMail, then create new keys and reauthorize their AI clients.

Use **Account settings** and your current password to change your own password. Accounts that sign in exclusively through single sign-on recover access through their [identity provider](/docs/sso-scim/).

## What each role can access

- **Personal settings** belong to the signed-in user. These include mailboxes, rules, labels, notification channels, report settings, the analysis switch and which mailboxes it analyzes, API keys, OAuth grants, signatures, language, contact notes and ignored senders.
- **Instance settings** are managed by administrators. These include AI providers, models and API credentials, mail security detection, MCP OAuth configuration, update checks and proxy management. Members can select an existing proxy for their own mailbox.
- **Mailbox data** is scoped to its owner, including for users with the Administrator role. The Members page shows mailbox counts. Administrators can manage member accounts there, while mail and mailbox details are available to each signed-in owner.
- **Personal audit records** are available to their owner. Administrators can also view anonymous authentication failures and instance AI usage.

## Upgrade an existing installation

On startup after the upgrade, DaMail's database migration automatically assigns existing personal data, including mailboxes and their mail, to the first administrator. Back up the database and keep the existing `MASTER_KEY` when following the [upgrade guide](/docs/upgrade/).

If you use DaMail on your own, sign in as usual. The **Members** entry in Settings is available if you need to add more users.

## Who needs to be trusted

DaMail enforces mailbox ownership in the application. All mailbox credentials on the instance are encrypted using the same `MASTER_KEY`. A server operator with access to the running service, the database and the key can technically access mailbox data and decrypt credentials. Host DaMail with an operator you trust. Grant the application’s Administrator role to trusted staff who can manage the instance and delete member accounts.

When you use shared AI features, DaMail sends the data needed for the feature to the model endpoint configured by the instance administrator.

## Plan capacity

Docker Compose runs one application process per instance. Mailbox permission cache invalidation is local to that process. Keep one application process and one `app` replica per database. CLI recovery or enabling protection uses PostgreSQL `LISTEN/NOTIFY` to close affected live connections. Recovery also restarts synchronization for the user’s enabled mailboxes.

Each active IMAP mailbox uses one long-lived IMAP IDLE connection. A few hundred mailboxes is a reasonable deployment size on a suitably provisioned host. For larger deployments, evaluate concurrent connections, open-file limits, mailbox provider limits, and the workload from synchronization and analysis on the intended host.
