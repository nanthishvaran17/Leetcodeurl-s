import time
import asyncio
from typing import Dict, Any, List, Tuple
from backend.logger import logger

# Store completed idempotent responses: key -> {"status_code": int, "body": bytes, "raw_headers": list[tuple[bytes, bytes]], "timestamp": float}
_IDEMPOTENCY_STORE: Dict[str, Dict[str, Any]] = {}
# Store in-flight requests: key -> asyncio.Event
_IDEMPOTENCY_IN_FLIGHT: Dict[str, asyncio.Event] = {}
_IDEMPOTENCY_LOCK = asyncio.Lock()

TTL_SECONDS = 300  # 5 minutes cache lifetime
_MUTATING_METHODS = ("POST", "PUT", "DELETE", "PATCH")


async def cleanup_expired_keys():
    """Periodically prunes expired idempotency keys."""
    now = time.time()
    async with _IDEMPOTENCY_LOCK:
        expired = [k for k, v in _IDEMPOTENCY_STORE.items() if now - v["timestamp"] > TTL_SECONDS]
        for k in expired:
            _IDEMPOTENCY_STORE.pop(k, None)


class IdempotencyMiddleware:
    """Pure ASGI idempotency middleware (zero BaseHTTPMiddleware task-group overhead)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        method = scope.get("method", "GET")
        if method not in _MUTATING_METHODS:
            await self.app(scope, receive, send)
            return

        idempotency_key = None
        for k, v in scope.get("headers", ()):
            kl = k.lower()
            if kl == b"x-idempotency-key" or kl == b"idempotency-key":
                idempotency_key = v.decode("latin1").strip()
                if idempotency_key:
                    break

        if not idempotency_key:
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        key = f"{method}:{path}:{idempotency_key}"
        now = time.time()

        async with _IDEMPOTENCY_LOCK:
            cached = _IDEMPOTENCY_STORE.get(key)
            if cached and (now - cached["timestamp"] < TTL_SECONDS):
                logger.info(f"[IDEMPOTENCY] Replaying cached response for key: {idempotency_key}")
                await self._send_cached(send, cached, b"HIT-IDEMPOTENT")
                return

            if key in _IDEMPOTENCY_IN_FLIGHT:
                event = _IDEMPOTENCY_IN_FLIGHT[key]
                try:
                    await asyncio.wait_for(event.wait(), timeout=30.0)
                    cached = _IDEMPOTENCY_STORE.get(key)
                    if cached:
                        await self._send_cached(send, cached, b"HIT-IDEMPOTENT-WAIT")
                        return
                except asyncio.TimeoutError:
                    pass

            event = asyncio.Event()
            _IDEMPOTENCY_IN_FLIGHT[key] = event

        status_code = 500
        captured_headers: List[Tuple[bytes, bytes]] = []
        body_chunks: List[bytes] = []

        async def send_wrapper(message):
            nonlocal status_code, captured_headers
            if message["type"] == "http.response.start":
                status_code = message.get("status", 200)
                captured_headers = [
                    (hk, hv) for hk, hv in message.get("headers", ())
                    if hk.lower() != b"content-length"
                ]
            elif message["type"] == "http.response.body":
                chunk = message.get("body", b"")
                if chunk:
                    body_chunks.append(chunk)
                if not message.get("more_body", False):
                    body_bytes = b"".join(body_chunks)
                    out_headers = list(captured_headers) + [
                        (b"content-length", str(len(body_bytes)).encode("ascii"))
                    ]
                    if status_code < 500:
                        async with _IDEMPOTENCY_LOCK:
                            _IDEMPOTENCY_STORE[key] = {
                                "status_code": status_code,
                                "body": body_bytes,
                                "raw_headers": list(captured_headers),
                                "timestamp": time.time(),
                            }
                    await send({
                        "type": "http.response.start",
                        "status": status_code,
                        "headers": out_headers,
                    })
                    await send({
                        "type": "http.response.body",
                        "body": body_bytes,
                        "more_body": False,
                    })
                return
            elif message["type"] != "http.response.start":
                await send(message)

        try:
            await self.app(scope, receive, send_wrapper)
        finally:
            async with _IDEMPOTENCY_LOCK:
                if key in _IDEMPOTENCY_IN_FLIGHT:
                    evt = _IDEMPOTENCY_IN_FLIGHT.pop(key)
                    evt.set()

    @staticmethod
    async def _send_cached(send, cached: Dict[str, Any], lookup_val: bytes):
        body_bytes = cached["body"]
        headers = [
            (hk, hv) for hk, hv in cached["raw_headers"]
            if hk.lower() not in (b"content-length", b"x-cache-lookup")
        ]
        headers.append((b"x-cache-lookup", lookup_val))
        headers.append((b"content-length", str(len(body_bytes)).encode("ascii")))
        await send({
            "type": "http.response.start",
            "status": cached["status_code"],
            "headers": headers,
        })
        await send({
            "type": "http.response.body",
            "body": body_bytes,
            "more_body": False,
        })
