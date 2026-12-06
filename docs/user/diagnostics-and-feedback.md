# Diagnostics and local feedback

T3 Code does not collect product usage data. It does not create an install ID or owner hash, and it does not send usage events to T3 or any product analytics endpoint.

## Relay connection diagnostics

T3 Connect sends connection timings, request paths, environment/thread IDs, and error types (no addresses, logs, or stack frames) to Axiom. Disable it with `DO_NOT_TRACK=1` or `T3CODE_OTEL_SDK_DISABLED` / `OTEL_SDK_DISABLED`. Administrators can also set `"telemetry": false` in [managed policy](./managed-policy.md#other-capabilities), which turns off relay connection traces only.

## Agent feedback (local only)

Optional tool for agents to report T3 Code bugs or missing capabilities. Reports are stored on this machine only and are never sent to T3. Configure in **Settings → Labs → Agent feedback**:

- **Off** (default): Feedback tools and `t3 feedback` are disabled.
- **When I ask**: Agents save a report only when you ask, shown as an interactive approval card. Nothing leaves your machine.
- **Automatic**: Also saves minimal automated reports (problem kind + tool/command name only—no text or conversation) when an agent hits a T3 tool failure; enables `t3 feedback` CLI reporting (up to 10/hour).

Approval cards show exactly what will be saved (expected/actual/workaround, turn outline with no text, and optional conversation text up to 16 KB). File paths, usernames, hostnames, git remotes, and secret-like strings are scrubbed before saving, and reports use one-off random IDs. Inspect local reports with `t3 feedback list [--json]`.

## Mobile crash reports and connection traces

The mobile app can send crash reports and connection traces through T3 Connect. Toggle **Send crash reports** and **Send connection traces** separately in **Settings → About T3 Code → Diagnostics**.

## Agent activity for mobile notifications

**Settings → Sharing & access → Publish agent activity** sends project/thread titles, model names, and turn status to the T3 Connect relay for [mobile notifications and live activities](./mobile-notifications.md). Turn it off directly on the host if you don't want it.

## Export diagnostics to your own OpenTelemetry receiver

Open **Settings → Maintenance → Diagnostics** (per environment) and enter OTLP HTTP endpoints (e.g. `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to verify connectivity.

`T3CODE_OTLP_*_URL` and standard `OTEL_EXPORTER_OTLP_*` env vars override saved settings (use `T3CODE_OTLP_HEADERS` / `T3CODE_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents for auth and protobuf).
