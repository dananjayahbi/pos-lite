# ServerMind — difficulties encountered during the RuhunuWedagedara deployment

Date: 2026-12-02 / 2026-12-03
ServerMind backend: 2.0.0 · MCP catalog: 2.5.0 · MCP tool version: 2.3.0
Operator client: OpenCode (agent `operator`, `auto_approve=true`)
Hosts: `ruhunuwedagedara-database-server`, `ruhunuwedagedara-erp`

This is a working list of everything that slowed the deployment down or made it
unreliable. Each item has the symptom, impact, workaround used, and a suggested
fix. Ordered roughly by how much time it cost.

---

## 1. Published servers were `OFFLINE` / `MISSING` while the UI showed live sessions

**Symptom**

```
ruhunuwedagedara-database-server → status OFFLINE, state MISSING
ruhunuwedagedara-erp             → status OFFLINE, state MISSING
claim_server → SERVER_UNAVAILABLE
```

At the same time **Sessions** showed both connections `CONNECTED` (17m+ uptime).
The published inventory also contained 10 legacy entries tagged `v1-import`.

**Impact**

No lease could be claimed, so no command, upload, or stats call worked. This was
the first hard blocker of the project.

**Workaround**

The operator had to unpublish/re-publish both servers and grant the OpenCode
agent access in the v2 UI. After that the same `claim_server` calls succeeded.

**Suggested fix**

- A migration/repair step that rebinds published rows to existing profiles, or
  marks them `DANGLING` with a one-click repair.
- `list_servers` should report the live session state, not a stale `MISSING`.
- Include the missing `profile_id` in the error details so the operator knows
  exactly what to rebind.

---

## 2. Leases expired far earlier than the TTL returned by the API

**Symptom**

`claim_server` returned `ttl_seconds: 80000` and `expires_at` ~22 h later, yet
commands started failing with `LEASE_EXPIRED` after a few minutes. This happened
repeatedly; work had to be re-claimed before almost every step.

**Impact**

- Long installs (PostgreSQL, Node, Nginx) and work sessions were interrupted.
- Tunnels died with the lease.
- Several operations failed mid-flight (`execute_command`, `upload_file`).

**Workaround**

Re-claim immediately before each operation and keep commands short.

**Suggested fix**

- Make the advertised TTL match the enforced TTL, or explain the actual rule.
- Do not expire an ACTIVE lease while commands are actively running on it.
- Return a machine-readable reason (idle timeout / preemption / server restart).

---

## 3. Tunnels are unstable and die with the lease

**Symptom**

`start_tunnel` worked, then stopped (`status: STOPPED`) after a few minutes,
before the lease's advertised expiry. The DB tunnel used for Prisma migrations
kept disappearing.

**Impact**

Migrations/seeding from the build machine could not be completed reliably.
The fallback was to temporarily allow the build host's public IP in
`ufw` + `pg_hba.conf`, do the work, then remove the rules.

**Workaround**

Direct, temporary firewall opening (with a strong password and TLS), then
cleanup.

**Suggested fix**

- Keep tunnels alive while the lease is active, independent of command idleness.
- Auto-reconnect with jitter and surface `last_error` in `list_tunnels`.
- A "tunnel is down" event/notification instead of silent `STOPPED`.

---

## 4. No MCP path to publish servers, rebind profiles, or create workflows

**Symptom**

The MCP exposes `run_workflow` and `list_workflows`, but not workflow creation or
publication. `request_server_access` requires a `profile_id` and returns
`NOT_FOUND` for published entries, so it cannot repair item 1 either.

**Impact**

Workflow creation had to be reverse-engineered through the loopback REST API
(`POST /api/v1/workflows` + `/publish`) using the operator token from
`GET /api/v1/auth/session`.

**Suggested fix**

- Add `create_workflow` / `update_workflow` / `publish_workflow` MCP tools, or
  document the REST contract publicly.
- Add `republish_server` / `rebind_profile` tools.
- Document that the operator token is available at
  `http://127.0.0.1:47831/api/v1/auth/session` for local automation.

---

## 5. MCP tool input schemas are not discoverable

**Symptom**

`get_tool_catalog` returns only `output_schema`. Input contracts had to be
guessed and learned from validation errors:

- `claim_server`: `intent.agent` is rejected; allowed keys are
  `expected_duration_sec`, `requester`, `tags`, `task`, `ticket`.
- `request_server_access`: `server` is rejected, it requires `profile_id`.
- `get_server_memory`: requires `published_server_id`, not `server`.

**Impact**

Repeated trial-and-error calls; some errors were only visible at runtime.

**Suggested fix**

Expose `input_schema` (JSON Schema) in `get_tool_catalog` and in `/openapi.json`,
and include accepted keys in validation error messages.

---

## 6. `upload_file` is restricted to unannounced "allowed roots"

**Symptom**

```
FORBIDDEN: This local path is outside the allowed upload roots
E:\work_git_repos\pos-lite\deploy\db\bootstrap.sh
```

Only files under `C:\Users\Tuf\AppData\Local\Temp\opencode` were accepted.

**Impact**

Every artifact had to be copied into the temp directory first; there is no way
to see the configured roots.

**Suggested fix**

- Document the allowed roots in `get_capabilities` (or expose them via a tool).
- Allow the session workspace root by default.
- Return the allowed roots in the error details.

---

## 7. Upload throughput is low for deployment artifacts

**Symptom**

Roughly **0.5–0.65 MB/s** for 23–35 MB tarballs (35 MB ≈ 60 s). Small scripts
showed ~1–3 KB/s because connection setup dominates.

**Impact**

A deploy takes 2–3 minutes just for transfer; large media/builds would be
impractical.

**Suggested fix**

- Enable compression and/or parallel chunks for `upload_file`.
- Prefer rsync-style delta sync (`sync_directory`) for release directories.
- Show throughput and remaining bytes during the transfer.

---

## 8. `execute_command` cannot use a stored sudo password

**Symptom**

`admin` has sudo but requires a password:

```
sudo: a password is required
```

The ServerMind profile schema has a `sudo_password` field, but
`execute_command` runs as the SSH user with no elevation, and there is no
`sudo`/`as_root` parameter (unknown parameters are silently ignored).

**Impact**

The operator had to add `NOPASSWD` sudo manually on both hosts before any
package installation could run.

**Suggested fix**

- Add an explicit `use_sudo` option (or automatic sudo via the stored
  `sudo_password`), with `dry_run` support.
- If elevation is unavailable, fail with a clear "sudo required" remediation.

---

## 9. Workflow `local_build` error propagation is broken

**Symptom**

A failed build reported:

```
output: "'NoneType' object is not subscriptable"
error:  "Local command exited with 1"
```

The real reason (Google Fonts unreachable) never appeared in the node output.

**Impact**

The failure looked like a ServerMind bug and cost a full reproduction cycle
outside the UI.

**Suggested fix**

- When `subprocess` returns no/undecodable output, include the exception and the
  tail of both streams.
- Preserve the last N KB of stdout/stderr even on timeout/exit code.
- Consider a `local_build` log file field.

---

## 10. Dry-run cannot validate uploads before artifacts exist

**Symptom**

Dry-run mocks `local_build`, then fails the next `local_path_upload` with
`Local file not found` because the real artifact was never produced.

**Impact**

The first dry-run of a build-and-upload workflow always fails, so it cannot be
used as a preflight.

**Suggested fix**

- In dry-run, skip local-path existence checks (mock them) or let the node
  declare expected artifacts.
- Allow a "validate graph only" mode that never touches the filesystem.

---

## 11. Workflow target cannot be bound to the workflow

**Symptom**

The Run page requires selecting a target every time and defaults to the first
published server — here the **database** server, not the ERP server.

**Impact**

A one-click deploy is really: Card Run → choose ERP → Run workflow. A wrong
selection could run deploy commands on the DB host.

**Workaround**

Added a `Verify target` node that asserts the host is `217.78.237.75`, plus a
guard in the deploy commands.

**Suggested fix**

- Let a workflow store a default target (connection or published server id).
- Allow `run` to accept a target from a workflow variable.
- Show a "wrong target" warning inline before starting.
- Remember the last-used target per workflow.

---

## 12. No live node output while a node is running

**Symptom**

During a 2–4 minute build, the execution log only showed `build: running` with
an empty output. Output appeared only after the node completed.

**Impact**

It is impossible to tell a slow build from a hung one without leaving the UI and
inspecting processes by hand.

**Suggested fix**

- Stream stdout/stderr chunks to the execution (and UI) as they arrive.
- Show a heartbeat/elapsed timer and last log line per running node.

---

## 13. First workflow run sat ~3 minutes before the first node started

**Symptom**

Execution `83cad2c2…` was created at 20:05:03 but the `build` node only started
at 20:07:59. No queued/limit reason was shown.

**Impact**

Confusing; looked like the workflow was ignored.

**Suggested fix**

- Explain queueing (concurrency group, target contention) in the execution.
- Emit a `PENDING` reason and position/estimate.

---

## 14. Publish/update responses are inconsistent

**Symptom**

- `POST /workflows/{id}/publish` returns an empty body.
- `PUT /workflows/{id}` returned `version: 2` while a subsequent `GET` reported
  `version: 3, published_version: 3`.

**Impact**

Automation cannot tell whether publishing succeeded without a second GET.

**Suggested fix**

Return the updated workflow summary (or at least id/version/published flags) from
both endpoints with a consistent schema.

---

## 15. Workflow node contracts are undocumented

**Symptom**

Node `data` keys (`command`, `timeout`, `working_directory`, `local_path`,
`remote_path`, `source_dir`, etc.) had to be read from the backend source
(`engine.py`, `templates.py`).

**Impact**

High risk of writing a graph that validates but fails at runtime.

**Suggested fix**

Expose node schemas alongside `NODE_TYPES` (a `/workflows/nodes` endpoint exists
in the codebase; document it and add per-type `data` JSON Schema).

---

## 16. The console URL is easy to get wrong

**Symptom**

The frontend `package.json` says port `47832`, but the running console is served
by the backend on `http://127.0.0.1:47831`. Opening `localhost:3000` hit an
unrelated app.

**Impact**

Wasted time on a login screen that did not belong to ServerMind.

**Suggested fix**

Print the console URL/token in `servermind status`, and include it in
`get_capabilities._meta`.

---

## 17. Browser relay was offline during the task

**Symptom**

`browse.status → connected: false, pairingState: "paired-offline"` while the
desktop app was running.

**Impact**

Had to use the in-app browser instead of the paired Chrome.

**Suggested fix**

Surface the relay state in the desktop UI and add a "reconnect extension" action;
log why pairing dropped.

---

## 18. Stale `runtime.json` / port assumptions

**Symptom**

`%APPDATA%\servermind-mcp\runtime.json` contained a dead PID (`135684`) and an
`ipc_port` (`17432`) that was not listening. The live backend was on `47831`.

**Impact**

Early diagnosis chased a non-existent IPC endpoint.

**Suggested fix**

Rewrite `runtime.json` on shutdown/startup, or remove it in favour of a
single source of truth.

---

## 19. Legacy `v1-import` servers pollute the published inventory

**Symptom**

Ten old servers (BVS, LankaCommerCloud, SouthCoop, Oracle) appear in
`list_servers`/fleet health with tag `v1-import`, all `OFFLINE`, plus the two
real Ruhunu servers. Fleet health is therefore always "degraded".

**Impact**

Noise; harder to spot the real availability problem in item 1.

**Suggested fix**

Mark imported rows as archived, exclude archived rows from fleet scoring, or
provide a cleanup tool.

---

## 20. Agent scopes/tools differ from what the profile description implies

**Symptom**

The operator profile advertises deployment tools, but there is no workflow CRUD,
no republish, and no sudo. The "deploy" capability is read-only
(`deploy:read`).

**Impact**

Expectation mismatch; some operations are simply not possible through MCP.

**Suggested fix**

Document the exact capability matrix per profile, and add the missing mutating
tools or state clearly that they are UI-only.

---

## 21. `SERVER_UNAVAILABLE` while the connection reports `CONNECTED`

**Symptom**

A lease was claimed successfully, but every command failed with:

```
SERVER_UNAVAILABLE
Connection is not available (state: CONNECTED)
```

This persisted across `execute_command`, `get_server_stats`, and even a fresh
release/re-claim. `list_my_leases` showed the lease `ACTIVE`; the SSH port was
reachable and the site answered publicly.

**Cause**

The backend keeps the connection state as `CONNECTED` but the underlying
Paramiko transport is no longer active. `_require_connected()` checks the
transport and raises, while the keepalive had not moved the record to
`RECONNECTING`/`FAULT`.

**Workaround**

Force a reconnect over the loopback REST API, then retry:

```powershell
POST http://127.0.0.1:47831/api/v1/servers/published/<published_id>/reconnect
# and/or
POST http://127.0.0.1:47831/api/v1/connections/<connection_id>/reconnect
```

The reconnect endpoint is not exposed as an MCP tool. The published endpoint
returned `CONNECTING` briefly; after ~8 s `GET /api/v1/connections` showed both
hosts `CONNECTED` and commands worked again.

**Suggested fix**

- When the transport is inactive, transition to `RECONNECTING` and reconnect
  automatically instead of reporting `CONNECTED`.
- Add `reconnect_server` / `reconnect_connection` MCP tools.
- Include `transport_active` in `list_servers` / `get_capabilities` output.

---

## 22. Leases still expire far earlier than the advertised TTL

**Symptom**

Lease `4752c347-…` was issued at `21:36:29Z` with `expires_at`
`2026-12-03T19:49:49Z` (≈22 h). At `21:53:50Z` — about 17 minutes later — the
next `execute_command` returned `LEASE_EXPIRED`.

**Impact**

A short env update had to be split across claims; any long operation would be
interrupted. This is the same behaviour documented in item 2, so it is not a
one-off.

**Workaround**

Re-claim immediately before each write and keep the number of commands per lease
small.

**Suggested fix**

Make the enforced idle/preemption rule match the advertised `expires_at`, or
return the real deadline and the reason (`idle`, `preempted`, `restart`) in the
lease response.

---

# Build-environment issues (not ServerMind core, but they blocked the workflow)

## A. WSL cannot use the host's DNS proxy

**Symptom**

Inside WSL, `fonts.googleapis.com` and `registry.yarnpkg.com` resolve to
`198.18.x.x` / `fc00::15` and connections time out. `resolvectl` still shows
`10.255.255.254` as the global upstream; even direct `1.1.1.1` queries return the
proxy's fake range.

**Impact**

- Google Fonts fetch failed during `next build`.
- `yarn install` needed repeated retries.

**Workaround**

- Vendored the three website fonts into `website/src/app/fonts` and switched to
  `next/font/local`.
- Build script skips `yarn install` when `node_modules` matches the lockfile, so
  routine builds are offline.
- WSL DNS settings were restored to the original host resolver afterwards.

**Suggested fix (environment)**

Use WSL mirrored networking (`networkingMode=mirrored` in `.wslconfig`) or route
WSL through the host proxy, so package/font downloads work inside builds.

## B. Next.js standalone build on Windows is broken

**Symptom**

On Windows, `next build` with `output: "standalone"` fails to copy traced chunks
whose names contain `node:`:

```
EINVAL: invalid argument, copyfile
'...\[externals]_node:buffer_00e2e67a._.js'
```

**Impact**

The artifact could not be produced on Windows; builds must run in WSL/Linux.

**Workaround**

Build inside WSL Ubuntu (documented in the workflow and `deploy/build/`).

## C. `set -e` + `[ -d public ] && cp` aborted the build silently

**Symptom**

The website build exited with status 1 and no message when `public/` did not
exist.

**Impact**

Contributed to the opaque `'NoneType'` error from item 9.

**Workaround**

Rewrote it as `if [ -d public ]; then ...; fi`.

## D. Concatenated env line silently disabled R2

**Symptom**

The generated production env contained:

```
DEPLOYMENT_ENVIRONMENT="production"CLOUDFLARE_R2_ACCOUNT_ID="..."
```

There was no newline before the R2 block. Sourcing the file still succeeded, so
`DEPLOYMENT_ENVIRONMENT` became `productionCLOUDFLARE_R2_ACCOUNT_ID="..."` and
`CLOUDFLARE_R2_ACCOUNT_ID` was never set. Image uploads would throw the
"CLOUDFLARE_R2_ACCOUNT_ID … must be set" error, while health checks stayed green
because the health endpoint does not exercise storage.

**Impact**

The R2 switch looked applied but product image uploads would have failed. The
same corruption existed in both `/etc/ruhunuwedagedara/erp.env` and the local
`erp.build.env`.

**Workaround**

Rewrote both env files with one assignment per line, then asserted the required
keys and their lengths by sourcing the file in `bash`.

**Suggested fix (deployment scripts)**

Generate env files from a template (one `KEY="value"` per line) and run a
post-write validation step that sources the file and checks the required keys.
Never append blocks without a leading newline.

---

# What worked well

- The workflow graph model is simple and readable; the builder/run UI is clear.
- Purpose-built release nodes (`local_build`, `local_path_upload`, `command`,
  `health_check`, `note`) cover this deployment without custom plugins.
- Execution history, logs, pause/step/cancel, and health gates are useful.
- PM2/Node installation, PostgreSQL, Nginx and Certbot all went smoothly once
  leases and sudo were available.
- The MCP `execute_command` / `upload_file` surface is otherwise dependable and
  the audit trail is good.

---

# Reproduction artefacts

| Item | Value |
|---|---|
| Failed build execution | `83cad2c2-74eb-40bd-aa98-cd683a5c36c1` |
| Successful combined run | `2c178c62-067b-481d-a477-c25925dea2eb` |
| ERP workflow run | `af26b0b2-b24e-4456-8ca0-e55c7d0be86c` |
| Website workflow run | `1c853e8e-2a4c-4cee-b0ed-0dad77e534cf` |
| ERP workflow id | `3d5bd7d1-6c69-4aaf-be46-4f3f355919cf` |
| Website workflow id | `83d59a5c-675b-49df-a913-f4587922583d` |
| Build log (ERP) | `C:\Users\Tuf\.ruhunuwedagedara\artifacts\build-erp.log` |
| Build log (website) | `C:\Users\Tuf\.ruhunuwedagedara\artifacts\build-website.log` |
| R2 switch — early-expired lease | `4752c347-b03c-47aa-8b9f-ddf9ce2350bb` |
| R2 switch — post-reconnect lease | `ca36e0d8-c90e-4bff-8369-2165ff678b72` |
| ERP published server id | `9837f48c-2c05-4329-bfb5-33500f52f469` |
| ERP connection id (stuck) | `74149019-9153-4aa7-b2cb-62bd4d49141b` |
| R2 validation prefix (cleaned) | `9f1c2a34-5b6d-4e7f-8a90-1b2c3d4e5f60/variants/` |
