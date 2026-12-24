# Flame Extended 0.2.0 (development preview)

Based on Flame-Revamped 2.0.0. The upstream license and existing features are retained.
The upstream application version remains 2.0.0 in this preview; 0.2.0 identifies
the Extended feature milestone.

## Home Assistant connection

1. Sign in to Flame and open Settings > Home Assistant.
2. Enter the Home Assistant base URL as reachable from inside the Flame container.
3. Create a long-lived access token in your Home Assistant user profile; prefer a
   dedicated account with the minimum permissions that work for your integration.
4. Save changes, then select Test connection. This calls only GET /api/ on the
   saved Home Assistant endpoint. No switch or service is called.
5. Enable the integration to discover switches in the application editor.

The token is write-only in the UI and is stored in /app/data/home-assistant.json
(owner-only mode 0600). It is **not encrypted at rest**. It is not part of the
normal Flame JSON export, so re-enter it after moving to a fresh data directory.
Full filesystem/appdata backups can contain it: protect those backups. An empty
token field retains the saved token only if the base URL is unchanged. Remove
connection deletes the stored credentials from the active settings; revoke the HA
token in HA if it is no longer needed. HTTPS with a trusted certificate is
recommended for both browser-to-Flame and Flame-to-HA connections. HTTP sends
credentials without transport encryption; only use it on a trusted private network.
The connection test refuses redirects and does not disable TLS validation.

## Assign switches to applications (0.2.0)

Open Applications > Edit and edit an application (or add one). Choose a Home
Assistant switch using the search field and dropdown. No switch assigned means
the application works exactly as before. Search by visible name or entity ID.
State is a read-only snapshot, updated when opening the editor or selecting
Refresh switches. A saved assignment remains editable even if the integration is
disabled, unreachable or the switch has disappeared. Only an authenticated user
can see switches or saved assignments; there are no home screen controls yet.

The server reads GET /api/states only from the saved HA origin and returns a
minimal projection of switch entities. No raw state attributes, service calls,
Docker socket, background polling, or probes of the application's URL are added.
The nullable apps.homeAssistantEntity column is added by migration 10. Legacy
apps and backups remain unassigned by default. JSON exports include assignments
but not the HA credential file. Back up the entire appdata directory while the
container is stopped before upgrading; do not share that backup.

## Test build

Build the development branch with Docker using the existing multi-stage
Dockerfile. Keep a separate copy of the original /app/data volume, created while
the original Flame container is stopped. Never mount the live volume twice.
The copy must be writable by UID 1000. The test container needs PASSWORD and does
not need the Docker socket or any additional Tailscale container.

    docker build -f .docker/Dockerfile.multiarch -t flame-extended:0.2.0 .

Run the server tests and client type check/build via the existing CI workflow.
