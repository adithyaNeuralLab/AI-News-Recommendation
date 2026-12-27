"""AI NewsHub Developer API — Zero-dependency Python 3 Example + Webhook Signature Verifier."""

import hashlib
import hmac
import json
import os
import time
import urllib.parse
import urllib.request

BASE_URL = os.environ.get("BASE_URL", "http://localhost:5000").rstrip("/")
API_KEY = os.environ.get("AINEWSHUB_API_KEY", "anh_live_your_key_here")


def api_get(path: str, params: dict | None = None) -> tuple[dict, dict]:
    qs = f"?{urllib.parse.urlencode(params)}" if params else ""
    req = urllib.request.Request(
        f"{BASE_URL}{path}{qs}",
        headers={"X-API-Key": API_KEY, "Accept": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        rate_headers = {
            k: v for k, v in resp.headers.items() if k.lower().startswith("x-ratelimit")
        }
        return json.loads(resp.read().decode("utf-8")), rate_headers


def verify_webhook_signature(raw_body: str, sig_header: str, secret: str, tolerance: int = 300) -> bool:
    parts = dict(seg.split("=", 1) for seg in sig_header.split(",") if "=" in seg)
    ts = int(parts.get("t", "0"))
    provided = parts.get("v1", "")
    if abs(int(time.time()) - ts) > tolerance:
        return False
    expected = hmac.new(secret.encode(), f"{ts}.{raw_body}".encode(), hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, provided.lower())


if __name__ == "__main__":
    results, limits = api_get("/api/v1/news/semantic-search", {"q": "renewable energy", "limit": 5})
    print("Rate-Limit Headers:", limits)
    for art in results.get("results", []):
        print("-", art.get("title"), f"({art.get('source')})")
