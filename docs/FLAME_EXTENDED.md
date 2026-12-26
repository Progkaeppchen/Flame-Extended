# Flame Extended 0.9.0 — installation and acceptance

Based on Flame Revamped and the original MIT-licensed Flame. The favicon and Apple Touch artwork are exact originals from pawelmalak/flame (client/public/icons). The Unraid PNG uses the original 180px Apple icon with the circular favicon silhouette. Attribution remains in LICENSE.md and README.md.

## Unraid / standalone Docker

Use `ghcr.io/progkaeppchen/flame-extended:0.9.0` (AMD64/ARM64). The preview does not publish `latest`. The XML in `unraid/flame-extended.xml` is a candidate template for manual install; Community Applications is not yet approved. The Icon URL is `https://raw.githubusercontent.com/Progkaeppchen/Flame-Extended/main/unraid/flame-extended.png` after merging; a preview branch URL may be used for testing before merge. No privileged mode or Docker socket is required for HA controls.

For an existing installation, stop Flame, make a complete cold backup of the existing /app/data mount (including SQLite, uploads and credentials), then update only the image tag. Keep the existing port, password and appdata path. The path must be writable by UID 1000. Never run two instances against the same SQLite database. Keep backup files private: raw appdata contains the HA token and signing key. The built-in JSON export does not export the HA token and is not a full appdata backup. On rollback, restore the cold appdata copy with the old image, rather than relying on reverse migrations. Migration 11 adds two opt-in fields; old applications retain their mappings and default to no start-on-open.

## Home Assistant

1. Open Settings → Home Assistant, enter the HA base URL reachable from Flame and a long-lived access token, save, then Test connection. Use a dedicated account with the appropriate access, HTTPS if available, and private networking. Keep dashboard admin authentication enabled; anyone with admin access can operate assigned entities.
2. In Applications → Edit, search for the entity. Supported on/off entities: switch (including existing template stack switches), light, input_boolean. Single-action entities: script, scene, button, enabled automation. Automation triggers respect conditions. A script already running cannot be executed again. Disabled automation or unavailable entities are not actionable. A scene/button can have an initial unknown HA state before its first activation; Flame treats a present available entity as ready, not a missing entity.
3. For an on/off entity, optionally enable “Start service when opening application” and enter 0–300 seconds. A normal authenticated card click opens a new startup tab, reads HA state, starts once if needed, waits for complete stack confirmation and then the extra delay. An already running service skips the delay. A modified click (Ctrl/Cmd/middle click), guest link or unconfigured app retains ordinary link behavior. Start/stop buttons do not open tabs. Cancelling opening does not undo a start. An already-busy or partial stack can be handled with the existing controls; Flame never automatically retries commands.
4. For stack examples see [home-assistant-paperless-stack.yaml](examples/home-assistant-paperless-stack.yaml). HA is responsible for startup/shutdown order and reporting `flame_stack_state`. No new periodic service URL probes are performed; the existing optional Flame health check should stay disabled for applications on sleeping disks. The startup tab reads only HA state for a bounded time. HA 'on' is not proof of actual application readiness; configure a delay appropriate to the service.

## Security / release checks

The server permits only fixed actions for stored entity IDs, rejects stale assignments and arbitrary targets/service paths, and keeps the token server-side. Guest responses omit control fields; authentication protects discovery, commands and startup-state checks. The startup tab consumes a short-lived session intent and receives only a server-resolved HTTP(S) URL, with no opener link or HA token in the URL. Existing CSP, URL-denylist, SVG sanitation, password-bound authentication and non-root runtime are retained. Historical upstream scan results do not guarantee an advisory-free image.

## Manual acceptance

- Backup and upgrade from 0.5.0. Confirm theme, custom title, old assignments, bookmarks and icon uploads remain.
- Check settings connection and About version. Verify guest controls are hidden.
- Set one stopped service (Jellyfin) to start-on-open, delay 15 s. Click ordinary card; observe HA start once, countdown only after HA reports on, then destination opened. Click again while running: no delay, no duplicate start. Test with 0 seconds.
- Paperless, Immich, Nextcloud: test with their existing template switches. Startup must wait for full stack confirmation before the delay. Test failure / partial stack safely; no navigation. Stop via button.
- Check iPhone Safari/Tailscale, desktop, popup-blocked case and a cancelled opening; cancel must not automatically stop a running service. Direct launch.html without intent must not start anything.
- Test light, input_boolean, a harmless script, scene, button, and enabled automation with a condition; blocked/unknown entity cannot act; no arbitrary action data. Existing switches still start/stop normally. Clear a mapping, reassign it and restart Flame.
- Try invalid delay, edit and save with a custom uploaded icon, remove an entity mapping, and verify values persist. Export JSON, inspect for no HA token, then restore in an isolated test instance. Confirm old backups lacking the fields still import.
- Favicon (desktop, iPhone add-to-home-screen), Unraid icon and template. Clear browser/Unraid icon cache only if needed. No forced custom title change, 30px visual buttons and 44px touch targets remain.
- Verify non-root container, health endpoint, image manifest for amd64/arm64; test a clean new appdata install as well as the upgrade. Leave the 1.0.0 tag/release unpublished until manual approval.

### Dependency audit

The first candidate's audit reported existing dependencies with advisories. Compatible updates were applied without `npm audit fix --force`, including DOMPurify, React Router, Express transitive body-parser, Multer, undici, and others. The build-only SQLite/node-gyp tar dependency is explicitly overridden to patched tar 8.2.1 (a major dependency update; use the matching Node headers already in the base image rather than the incompatible legacy tar-stream download in node-gyp. The multiarch build check is required). The remaining two moderate npm audit findings concern cron-parser and its parent node-schedule; `utils/jobs.js` only passes two fixed cron expressions, not user input. Do not downgrade node-schedule to 0.1.13 or force an incompatible cron-parser major update. Recheck advisories and runtime reachability at 1.0; a package audit does not scan the operating system image. Until manual approval, version checking points to the candidate branch instead of the old upstream version on main; switch the default branch back to main for 1.0.0.
