# Flame Extended 0.5.0 (development preview)

Based on Flame-Revamped 2.0.0. The upstream license and existing features are retained.
The upstream application version remains 2.0.0 in this preview; 0.5.0 identifies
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

## Assign switches to applications (since 0.2.0)

Open Applications > Edit and edit an application (or add one). Choose a Home
Assistant switch using the search field and dropdown. No switch assigned means
the application works exactly as before. Search by visible name or entity ID.
State is a read-only snapshot, updated when opening the editor or selecting
Refresh switches. A saved assignment remains editable even if the integration is
disabled, unreachable or the switch has disappeared. Only an authenticated user
can see switches or saved assignments.

The server reads GET /api/states only from the saved HA origin and returns a
minimal projection of switch entities. No raw state attributes or Docker socket are exposed.
The nullable apps.homeAssistantEntity column is added by migration 10. Legacy
apps and backups remain unassigned by default. JSON exports include assignments
but not the HA credential file. Back up the entire appdata directory while the
container is stopped before upgrading; do not share that backup.

## Start and stop controls (0.3.0)

Assigned apps display a separate 30px visible button within a 44px hit area on authenticated dashboards: green
play for off, red stop for on, grey question mark for unknown/unavailable, and
a spinner while a command waits for confirmation. All cards share a common icon and text layout; unassigned and guest cards omit the control. Opening an app still navigates to its link only.
The dashboard reads HA state every 15 seconds while visible and every 4 seconds
while a command is pending; hidden tabs and guests do not poll. This reads HA's
existing states, not the application URL and not the disks. It is not a health
check: on means HA reports the switch on, not that the app web server is ready.

Only the stored switch for the application ID can be targeted. The server checks
the current HA state and rechecks the mapping and settings before calling
switch.turn_on or switch.turn_off. It never uses toggle. Multiple simultaneous
commands and duplicate mappings are guarded server-side. An unconfirmed command
is held for up to 60 seconds after the request finishes; no automatic service
retry is performed. Errors and unavailable states prevent blind switching.
No database migration is needed for 0.3.0, 0.4.0 or 0.5.0.

## Stack switches (0.4.0)

Configure one Home Assistant template switch per stack. Flame never receives
member IDs or executes scripts directly; HA owns the start order, reverse stop
order, waits, timeouts and mutual exclusion. Assign the template switch in the
same editor as an ordinary switch, where it is marked [Stack]. Existing single
switch mappings are unchanged.

The template switch can expose a `flame_stack_state` attribute: `off` (all
members off), `on` (all running), `busy` (sequence executing), `partial` (some
running, some off), or `unknown`. A partial stack uses the normal switch's
native `on` state and an amber stop button; stop the remaining members before
restarting. Unknown states are disabled. The busy indicator and command guard
also work for actions started from Home Assistant and after Flame restarts;
no automatic service retries. Unrecognized or inconsistent stack markers fail
closed. Only this allowlisted attribute is exposed, not raw HA attributes.

See [example HA package](examples/home-assistant-paperless-stack.yaml). Replace
all placeholder member IDs throughout, verify dependency order and adapt wait
times/readiness conditions before loading. Use a single `mode: single` script
per stack and launch via `script.turn_on` so the HA API can return promptly.
The script waits for each member's switch state, aborts on timeout or unknown
state and stops in reverse order. A running Docker switch alone is not proof
that Redis, Tika, Gotenberg, etc. are ready. Keep shared dependencies outside
independently stopped stacks. No app URL probes, scheduling or auto-start are
added by Flame. The example is not an installation-specific configuration;
check it in HA and test before using with valuable data.

## Card layout refinement (0.5.0)

All apps use an identical row, fixed icon size, title/description line heights
and 3px text gap. Long titles and descriptions are ellipsized consistently.
Assigned cards use a 30px square control face with the original 6px corner
radius, an independent 44px hit area, and a margin from the column edge.
Guest and unassigned cards still have no control. Stack behavior and data
are unchanged; no additional polling or disk access.

## Test build

Build the development branch with Docker using the existing multi-stage
Dockerfile. Keep a separate copy of the original /app/data volume, created while
the original Flame container is stopped. Never mount the live volume twice.
The copy must be writable by UID 1000. The test container needs PASSWORD and does
not need the Docker socket or any additional Tailscale container.

    docker build -f .docker/Dockerfile.multiarch -t flame-extended:0.5.0 .

Run the server tests and client type check/build via the existing CI workflow.
