# MASTER PROMPT: Android app, relay, server name and GitHub releases

Paste this whole file into your coding agent (Claude Code or similar), opened in the `atl-main` project.

---

## 1. Your role and rules

You are a senior Android and Node.js engineer. Turn the existing web dashboard in this repository into a production Android app with full feature parity, without breaking the website.

Rules:
- Read the code before changing it. The facts in section 2 are a starting point, so verify them.
- Work phase by phase (section 13). After each phase run the tests, commit, and report what works, what does not, and what you could not test.
- Work on branch `feature/android-app`. Never force-push. Never commit `.env`, keystores, tokens, databases or logs.
- Never say something works unless you ran it. Device-only tests go into a checklist for me.

Ask me these first, in one message:
1. App name. Suggest: **ATL Command**, **LightRise**, **Lumen Guild**, **Dawnforge**, **GuildBeacon**.
2. GitHub repository URL, and whether it is public or private.
3. Public server URL. Is it HTTPS?
4. Is the relay at `144.217.64.5:9339` mine or a third party's?

`applicationId` is `com.atl.dashboard`. Confirm it once before the first release. It never changes afterwards, even if the app name does.

## 2. What the project is

- Node 18+, Express, EJS server-rendered pages, better-sqlite3, Socket.IO, discord.js bot, Discord OAuth (passport-discord).
- Auth uses `access_token`, `refresh_token` and `session_id` httpOnly cookies, plus an express-session CSRF token.
- Pages (`routes/pages.js`, `server.js`, `routes/security.js`): splash, dashboard, members, analytics, bot, moderation, events, profile, settings, sessions, owner, roles, users, user detail, console, languages, warboard, warboard logs, warboard DM, my hero images, flag calls, attack plans, widgets, security notice.
- PWA files: `public/manifest.json`, `public/service-worker.js`, `public/offline.html`.
- The names "HyperCity" and "Arise To Light" / "ATL" are both hardcoded in many files.
- Permissions are in `db/schema.sql` and `middleware/roles.js`.

## 3. Phase 0: fix security problems first

The app will expose this server to more networks, so fix these before anything else:
1. `middleware/csrf.js` logs all headers (including cookies), the body and the CSRF token. Remove that logging.
2. The same file returns the real CSRF token in the 403 response. Return only an error message.
3. Remove the temporary CSRF bypass for hero DELETE and fix the client so it sends the token.
4. `server.js` prints the start of the bot token and very verbose Discord debug logs. Remove the token output and put debug logs behind `DEBUG=1`.
5. Fail at startup if `JWT_SECRET` or `SESSION_SECRET` is empty.
6. Check every `/api` route for a permission check on the server and list any that lack one.

## 4. Server name from `.env`

Add to `.env` and `.env.example`:

```
SERVER_NAME=PATEL
SERVER_SHORT_NAME=PATEL
SERVER_TAGLINE=Guild dashboard and control room
```

- Create one module, `config/brand.js`, and expose it to all EJS views through `app.locals`.
- Replace every user-visible "HyperCity", "Arise To Light" and "ATL": page titles, splash, loading screen, sidebar, topbar, nav, maintenance, offline page, manifest (serve it dynamically), client JS, Discord embeds, DMs, backup messages and the console startup banner.
- For names already stored in the database, use a `{SERVER_NAME}` placeholder or a safe migration. Do not overwrite text an admin customised.
- Do not rename `DB_PATH`, cookie names or storage keys, because that would lose data or log people out.
- Escape the name everywhere, limit it to 32 characters and support non-English text.
- Add public `GET /app/config` returning `{ app: "atl-dashboard", apiVersion, serverName, shortName, tagline, minAppVersion, brandRevision }`.
- After I edit `.env` and restart the server, the website shows the new name at once. The app shows it at its next config check, including in the intro.
- The name under the phone's launcher icon is fixed when the APK is built (section 10). `SERVER_NAME` changes only names inside the app.

## 5. App architecture: bundled UI, only data loads

Build a native Kotlin app with a WebView (min SDK 26, latest stable target SDK).

- Copy `public/css`, `public/js`, icons, clan images, fonts, Bootstrap Icons and the EJS views into the APK during the Gradle build. There is one source of truth: never edit copies by hand. Do not bundle `public/uploads`.
- Replace CDN links with local files.
- Use `shouldInterceptRequest` to serve bundled files for GET requests to the configured server's origin. Keeping the same origin means cookies, CSRF, relative URLs and Socket.IO behave as on the web.
- Pages: add server support so a request with header `X-App-Client: 1` returns `{ view, locals }` as JSON in place of HTML. The same auth and permission middleware must run. Send only fields the page needs.
- The app renders that JSON with the bundled EJS templates (precompiled, with includes). Page scripts must run exactly once per visit.
- Show the bundled layout and skeleton immediately, then cached data, then fresh data.
- Disable the PWA service worker and install banner inside the app.
- Compare the app version with `apiVersion` and `minAppVersion`, and show "Update required" if the app is too old.

## 6. First-launch "Connect server" screen

Order: intro animation, connect (first time only), Discord login, dashboard.

- One field for the server link, plus Paste, QR scan and a Connect button.
- Normalise the link and call `/app/config`. Accept it only if `app` equals `atl-dashboard`.
- Show clear errors for a wrong link, no internet, timeout, bad certificate or old server.
- On success show "Connected to {SERVER_NAME}", save the link, and never show this screen again at startup.
- "Change server" lives in Settings. It asks for confirmation, then clears cookies and cached data.
- If the server is down later, show cached data with an offline banner and Retry. Do not return to the connect screen.
- Require HTTPS in release builds. If I insist on an HTTP address, show a visible warning that logins can be intercepted.

## 7. Discord login and "already authorised"

- On start, call `/auth/status`. If authenticated, open the dashboard with no login screen.
- Open Discord login in a Chrome Custom Tab, not inside the WebView.
- Flow: the app creates a verifier and sends its hash to `/auth/discord?app=1`. Keep this and `state` on the server. After the callback, redirect to `atlapp://auth?code=...` with a single-use code valid for 60 seconds. The app WebView sends code plus verifier to `/auth/app/exchange`, which sets the cookies. Never put tokens in the URL.
- For returning users pass `prompt: 'none'` to `passport.authenticate` (passport-discord 0.1.4 forwards it), so an already authorised user skips the consent screen. If Discord returns an error, retry once without it.
- `setAuthCookies` in `routes/auth.js` currently revokes all earlier sessions, so logging in on the phone logs out the website. Add a session `platform` column and keep one session each for web and app.
- Logout clears cookies and cached data.
- `DISCORD_CALLBACK_URL` must be the public server URL and be registered in the Discord developer portal.

## 8. Intro animation (movie style)

Build it with bundled HTML, Canvas and CSS. No video file, so the name can change and the APK stays small.

| Time | Scene |
|---|---|
| Before 0 s | Android system splash: icon on `#07050f`, matching the first frame |
| 0.0 to 0.8 s | Dark sky, small light particles drift in |
| 0.8 to 1.8 s | A beam of light rises and reveals the skyline from `splash.ejs` |
| 1.8 to 2.8 s | `SERVER_NAME` appears letter by letter with a glow and light sweep |
| 2.8 to 3.5 s | Tagline fades in, camera zooms through into the UI |

- Drive all scenes from one `requestAnimationFrame` clock.
- Load config, login status and cached data in parallel. The animation must not add waiting time beyond its own length.
- Full version on first launch and after a server name change. Later launches use a 1.2 s version.
- Add a Skip button, an on/off setting, a mute setting if sound is added (off by default), and respect reduced motion.
- Before a server is connected, use the app name. After connecting, use `SERVER_NAME`.
- Fit long names to the screen and split letters by grapheme so Indian scripts stay intact.
- Target 60 fps on a mid-range phone, with fewer particles on weak devices. If anything fails, go straight to the app.

## 9. Client database and fast sync

- Use IndexedDB for page data and API GET results, keyed by server URL and user ID.
- Show cached data first, then refresh in the background and update only what changed.
- Server: add a `data_versions` table with a counter per topic (members, warboard, flag calls, attack plans, events, settings, roles and so on). Use SQLite triggers so changes from the bot and the website are counted too.
- Add `GET /api/sync/versions`, filtered by permission. Fetch only topics whose number changed.
- Emit a Socket.IO `data:changed` event for live refresh. Check versions again on app resume, reconnect and pull-to-refresh.
- Writes need a connection in version 1. Disable buttons while offline and never silently queue actions such as bans or DMs.
- Never cache tokens. On 401, 403, role change or logout, purge the affected data.
- Add database migrations, a size limit, "Last updated" time and a Clear cache button.

## 10. Signing, names and one-click build

- Generate one release keystore **once**. Give me instructions to back it up in two safe places.
- Store it in GitHub Actions secrets: `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`. Never create a new key during a build. Fail if secrets are missing.
- Workflow `.github/workflows/release.yml` with manual inputs `app_name`, `version` and `notes`. One click: test, build, sign, verify with `apksigner`, create tag `vX.Y.Z`, create the GitHub Release, upload `app-X.Y.Z.apk` and its `.sha256`.
- `versionCode = major*10000 + minor*100 + patch`, and it must be higher than the last release.
- Also provide `build-apk.sh` and `build-apk.bat` with the same name and version options.
- Tell me how to complete Android developer verification and register the package name and signing key. Check the current rules at developer.android.com/developer-verification.

## 11. "Updates" tab and in-app update

Add an **Updates** tab in the app showing current version, latest version, release notes, size, last check, "Check now" and "Open on GitHub".

- Read `https://api.github.com/repos/OWNER/REPO/releases/latest`. Cache the result, use ETag, check at most every 6 hours automatically.
- If the repository is private, publish APKs to a separate public releases repository. **Never put a GitHub token in the APK.**
- When the user taps Update, **first** check `canRequestPackageInstalls()`. If not allowed, explain and open the "Install unknown apps" setting. Show Download only after permission is granted.
- Show downloading state, percentage, MB done and total, speed, cancel and retry. Resume partial downloads if possible.
- Before installing, verify SHA-256, package name, higher version code and the same signing certificate.
- Install with `PackageInstaller`. Android may ask the user to confirm, so do not promise silent installs.
- Delete the APK after a successful update (on `MY_PACKAGE_REPLACED` and again on next launch). Keep it if installation was cancelled.
- Cached data and login must survive updates.

## 12. Relay server

Put the client in `relay/relay_client.py`, with settings in `.env`: `RELAY_URL`, `RELAY_SECRET`, `RELAY_NAME` (default `SERVER_NAME`), `LOCAL_URL` (must match `PORT`; my sample used 3227 but `.env.example` says 3000).

My first sample had these faults: it drops request bodies (so login refresh and all saves fail), handles one request at a time, follows redirects (breaks OAuth), can lose repeated `Set-Cookie` headers, forwards wrong compression headers and never reconnects. Start from this and verify the message format against the relay's documentation:

```python
# pip install aiohttp python-dotenv
import asyncio, base64, json, os
import aiohttp
from dotenv import load_dotenv

load_dotenv()
RELAY_URL = os.environ["RELAY_URL"]
LOCAL_URL = os.getenv("LOCAL_URL", "http://127.0.0.1:3000")
HEADERS = {
    "X-Relay-Secret": os.environ["RELAY_SECRET"],
    "X-Relay-Mount": "/",
    "X-Relay-Name": os.getenv("RELAY_NAME") or os.getenv("SERVER_NAME", "My Server"),
}
SKIP = {"connection", "keep-alive", "transfer-encoding", "upgrade", "content-length"}

async def handle(session, ws, d):
    try:
        url = LOCAL_URL + d["path"] + (f'?{d["query"]}' if d.get("query") else "")
        # ASSUMPTION: the relay sends the request body as base64 in "b64"
        body = base64.b64decode(d["b64"]) if d.get("b64") else None
        headers = {k: v for k, v in (d.get("headers") or {}).items() if k.lower() not in SKIP}
        async with session.request(d["method"], url, headers=headers, data=body,
                                   allow_redirects=False) as resp:
            out = {k: v for k, v in resp.headers.items() if k.lower() not in SKIP}
            cookies = resp.headers.getall("Set-Cookie", [])
            if cookies:
                # ASSUMPTION: the relay accepts a list for repeated headers
                for k in [k for k in out if k.lower() == "set-cookie"]:
                    del out[k]
                out["Set-Cookie"] = cookies
            await ws.send_json({"type": "resp_start", "id": d["id"],
                                "status": resp.status, "headers": out})
            async for chunk in resp.content.iter_chunked(32768):
                await ws.send_json({"type": "resp_chunk", "id": d["id"],
                                    "b64": base64.b64encode(chunk).decode()})
            await ws.send_json({"type": "resp_end", "id": d["id"]})
    except Exception as e:
        print("request failed:", type(e).__name__)
        if not ws.closed:
            # if a response already started, check how the relay wants it aborted
            await ws.send_json({"type": "resp_start", "id": d["id"], "status": 502, "headers": {}})
            await ws.send_json({"type": "resp_end", "id": d["id"]})

async def main():
    delay = 1
    tasks = set()
    async with aiohttp.ClientSession(auto_decompress=False,
                                     cookie_jar=aiohttp.DummyCookieJar(),
                                     timeout=aiohttp.ClientTimeout(total=None, sock_connect=10)) as s:
        while True:
            try:
                async with s.ws_connect(RELAY_URL, headers=HEADERS, heartbeat=30,
                                        max_msg_size=32 * 1024 * 1024) as ws:
                    delay = 1
                    async for m in ws:
                        if m.type != aiohttp.WSMsgType.TEXT:
                            continue
                        d = json.loads(m.data)
                        if d.get("type") == "req":
                            t = asyncio.create_task(handle(s, ws, d))
                            tasks.add(t)
                            t.add_done_callback(tasks.discard)
            except (aiohttp.ClientError, asyncio.TimeoutError, OSError) as e:
                print("relay disconnected:", type(e).__name__)
            await asyncio.sleep(delay)
            delay = min(delay * 2, 60)

asyncio.run(main())
```

Security requirements:
- `ws://` and `http://` are unencrypted. Cookies, Discord login codes and the relay secret can be read on the way, and whoever runs the relay sees everything. Use `wss://` and HTTPS. If the relay cannot, use Cloudflare Tunnel or a domain with Caddy.
- Behind a relay every visitor can look like `127.0.0.1`, which breaks per-user rate limits and location. Trust a forwarded IP header only if the relay sets it safely.
- Check WebSocket support. If the relay has none, make sure Socket.IO long polling works.
- Add tests with a fake relay: GET, POST, redirect, three cookies, large image, parallel requests, reconnect.

## 13. Phases and acceptance tests

0. Security fixes.
1. `SERVER_NAME` and `/app/config`.
2. App shell, bundled assets, connect screen.
3. Discord login.
4. All pages through bundled templates. Make a parity table: every page, button, upload, download, permission and live event, marked pass or fail for web and app.
5. Client database and sync.
6. Intro animation and UI polish (safe areas, back button, dark theme, haptics, loading and error states).
7. Relay.
8. Signing and release workflow.
9. Updates tab.

Done means:
- Fresh install asks for the server link once. Second start goes straight in.
- A member and an owner each see only what their permissions allow, with server checks enforced.
- Changing `SERVER_NAME` to PATEL and restarting shows PATEL on web, app, intro and bot messages.
- Cached screens open in under 1 s after the intro, including offline.
- Release 1.0.0 updates to 1.0.1 in-app with the same key, keeping login and data.

## 14. Push and release

After tests pass: commit in small steps, push `feature/android-app`, open a pull request with the parity table, and after I approve, merge and run the release workflow. If you lack GitHub access, give me the exact commands.

## 15. Ideas for version 2 (do not build until I ask)

Push notifications for flag calls and attack plans, biometric lock, home-screen widget, multiple saved servers, per-server colour theme from `.env`, deep links to a page, crash reports with private data removed.

## Update to section 5
All views, CSS, JS, images and icon fonts ship inside the APK. Opening a page must not download its HTML. The server returns `{view, locals}` for `X-App-Data: 1`; the app saves it and renders it with the bundled template.
