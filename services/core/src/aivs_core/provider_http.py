"""Bounded asynchronous HTTP helpers for external Provider responses."""
from __future__ import annotations

import json
from typing import Any

PROVIDER_RESPONSE_MAX_BYTES = 2 * 1024 * 1024


class ProviderResponseTooLarge(ValueError):
    """Raised when a Provider response exceeds the configured byte ceiling."""


async def post_json_limited(
    client: Any,
    url: str,
    *,
    payload: dict[str, Any],
    headers: dict[str, str],
    max_bytes: int = PROVIDER_RESPONSE_MAX_BYTES,
) -> tuple[int, Any | None]:
    """POST JSON and buffer at most ``max_bytes`` of a 200 response body.

    The caller configures the AsyncClient with TLS verification enabled and
    ``follow_redirects=False``. Non-200 response bodies are deliberately not
    read or surfaced to callers.
    """
    if max_bytes <= 0:
        raise ValueError("max_bytes must be positive")
    async with client.stream("POST", url, json=payload, headers=headers) as response:
        if response.status_code != 200:
            return int(response.status_code), None
        body = bytearray()
        async for chunk in response.aiter_bytes():
            if len(body) + len(chunk) > max_bytes:
                raise ProviderResponseTooLarge("Provider response exceeds byte limit")
            body.extend(chunk)
        return int(response.status_code), json.loads(body)
