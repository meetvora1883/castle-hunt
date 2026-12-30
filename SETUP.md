# Setup

## Server
Add `SERVER_NAME`, `SERVER_SHORT_NAME` and `SERVER_TAGLINE` to `.env` (see `.env.example`), then restart.

## Signing key (make it once, back it up twice)
    keytool -genkeypair -v -keystore release.jks -alias castlehunt -keyalg RSA -keysize 4096 -validity 10000
    base64 -w0 release.jks
In GitHub: Settings, Secrets and variables, Actions. Add `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS` (`castlehunt`), `KEY_PASSWORD`.

## Push and release
    git init && git add . && git commit -m "Initial Castle Hunt release" && git branch -M main
    git remote add origin https://github.com/meetvora1883/castle-hunt.git
    git push -u origin main
Then open Actions, Release APK, Run workflow (or build locally with `build-apk.bat` / `build-apk.sh`). The in-app updater needs a public repository.

## Relay (ludus-relay compatible)
Built-in Node.js relay (recommended — starts automatically with `node server.js`):
Set in `.env`:
    RELAY_ENABLED=true
    RELAY_URL=ws://<RELAY_IP>:<RELAY_PORT>/_relay/connect
    RELAY_SECRET=<YOUR_RELAY_SECRET>
    RELAY_MOUNT_PATH=/
    RELAY_NAME=Castle Hunt

Standalone Python relay:
    pip install -r relay/requirements.txt
    python relay/relay_client.py

Use only a relay you control, preferably with `wss://` behind TLS.
