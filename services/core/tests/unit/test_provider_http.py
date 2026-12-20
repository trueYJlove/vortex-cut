from __future__ import annotations

import asyncio

import httpx
import pytest

from aivs_core.provider_http import ProviderResponseTooLarge, post_json_limited


@pytest.mark.asyncio
async def test_redirect_is_returned_without_following_location() -> None:
    requests: list[httpx.Request] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(302, headers={"Location": "https://redirect.test/"})

    transport = httpx.MockTransport(handler)
    async with httpx.AsyncClient(
        transport=transport, follow_redirects=False, trust_env=False, verify=True,
    ) as client:
        status, payload = await post_json_limited(
            client, "https://provider.test/chat/completions",
            payload={"model": "test"}, headers={},
        )

    assert status == 302
    assert payload is None
    assert len(requests) == 1
    assert str(requests[0].url) == "https://provider.test/chat/completions"


@pytest.mark.asyncio
async def test_oversized_provider_response_is_stopped_at_byte_limit() -> None:
    async def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=b"x" * 64)

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(handler), follow_redirects=False,
        trust_env=False, verify=True,
    ) as client:
        with pytest.raises(ProviderResponseTooLarge):
            await post_json_limited(
                client, "https://provider.test/chat/completions",
                payload={"model": "test"}, headers={}, max_bytes=8,
            )


@pytest.mark.asyncio
async def test_async_provider_requests_can_progress_concurrently() -> None:
    arrived = 0
    both_arrived = asyncio.Event()

    async def handler(_request: httpx.Request) -> httpx.Response:
        nonlocal arrived
        arrived += 1
        if arrived == 2:
            both_arrived.set()
        await asyncio.wait_for(both_arrived.wait(), timeout=1.0)
        return httpx.Response(200, json={"choices": []})

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(handler), follow_redirects=False,
        trust_env=False, verify=True,
    ) as client:
        results = await asyncio.gather(
            post_json_limited(
                client, "https://provider.test/one", payload={"n": 1}, headers={},
            ),
            post_json_limited(
                client, "https://provider.test/two", payload={"n": 2}, headers={},
            ),
        )

    assert results == [(200, {"choices": []}), (200, {"choices": []})]
