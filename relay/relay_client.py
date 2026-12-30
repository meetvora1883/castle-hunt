# pip install aiohttp python-dotenv
import asyncio
import base64
import json
import os
from urllib.parse import urlparse, urlunparse
import aiohttp
from dotenv import load_dotenv

load_dotenv()

def normalize_relay_url(raw: str) -> str:
    url = (raw or "").strip()
    if not url:
        raise KeyError("RELAY_URL is required")
    if url.startswith("http://"):
        url = "ws://" + url[len("http://"):]
    elif url.startswith("https://"):
        url = "wss://" + url[len("https://"):]
    elif "://" not in url:
        url = "ws://" + url
    parsed = urlparse(url)
    path = parsed.path if parsed.path and parsed.path != "/" else "/_relay/connect"
    return urlunparse((parsed.scheme, parsed.netloc, path, "", parsed.query, ""))

RELAY_URL = normalize_relay_url(os.getenv("RELAY_URL") or os.getenv("RELAY_WS_URL") or "")
LOCAL_PORT = os.getenv("PORT", "3000")
LOCAL_URL = (os.getenv("LOCAL_URL") or f"http://127.0.0.1:{LOCAL_PORT}").rstrip("/")
RELAY_MOUNT = "/" + (os.getenv("RELAY_MOUNT_PATH") or os.getenv("RELAY_MOUNT") or "/").strip().strip("/")
if RELAY_MOUNT != "/" and not RELAY_MOUNT.startswith("/"):
    RELAY_MOUNT = "/" + RELAY_MOUNT

HEADERS = {
    "X-Relay-Secret": os.environ["RELAY_SECRET"],
    "X-Relay-Mount": RELAY_MOUNT,
    "X-Relay-Name": os.getenv("RELAY_NAME") or os.getenv("SERVER_NAME", "Castle Hunt"),
}
SKIP = {"connection", "keep-alive", "transfer-encoding", "upgrade", "content-length"}

async def handle(session, ws, d):
    rid = d["id"]
    started = False
    try:
        path = d.get("path") or "/"
        if not path.startswith("/"):
            path = "/" + path
        url = LOCAL_URL + path + (f'?{d["query"]}' if d.get("query") else "")
        raw_b64 = d.get("body_b64") or d.get("b64") or ""
        body = base64.b64decode(raw_b64) if raw_b64 else None
        headers = {k: v for k, v in (d.get("headers") or {}).items() if k.lower() not in SKIP}
        async with session.request(d["method"], url, headers=headers, data=body,
                                   allow_redirects=False) as resp:
            out = {k: v for k, v in resp.headers.items() if k.lower() not in SKIP}
            cookies = resp.headers.getall("Set-Cookie", [])
            if cookies:
                for k in [k for k in out if k.lower() == "set-cookie"]:
                    del out[k]
                out["Set-Cookie"] = cookies
            await ws.send_json({"type": "resp_start", "id": rid,
                                "status": resp.status, "headers": out})
            started = True
            async for chunk in resp.content.iter_chunked(32768):
                await ws.send_json({"type": "resp_chunk", "id": rid,
                                    "b64": base64.b64encode(chunk).decode()})
            await ws.send_json({"type": "resp_end", "id": rid})
    except Exception as e:
        print("request failed:", type(e).__name__, str(e))
        if not ws.closed:
            if started:
                await ws.send_json({"type": "resp_err", "id": rid, "error": type(e).__name__})
            else:
                await ws.send_json({"type": "resp_err", "id": rid, "error": f"Bad gateway: {type(e).__name__}"})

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
                    print(f"[relay-py] Connected to {RELAY_URL} as '{HEADERS['X-Relay-Name']}' on mount '{RELAY_MOUNT}'")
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

if __name__ == "__main__":
    asyncio.run(main())
