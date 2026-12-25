'''
File:   heavy.py
Brief:  Bounded offload of CPU/subprocess-heavy work off the event loop.
Author: Mistress-Lukutar
Date:   2026-12-25
Version: v1.0.0
'''
import asyncio
import os
from typing import Any, Callable

# One heavy task per core: parallel uploads / thumbnail regenerations then
# scale across cores (subprocesses and GIL-free C code) without a queue of
# workers oversubscribing the CPU.
HEAVY_SLOTS = max(1, os.cpu_count() or 2)

# asyncio.Semaphore is loop-bound; uvicorn runs one loop per process.
_semaphore: asyncio.Semaphore | None = None


def _get_semaphore() -> asyncio.Semaphore:
    global _semaphore
    if _semaphore is None:
        _semaphore = asyncio.Semaphore(HEAVY_SLOTS)
    return _semaphore


async def run_heavy(fn: Callable[..., Any], *args: Any) -> Any:
    '''Run a blocking function in a worker thread, capped at core count.

    Use for Pillow work, ffmpeg/cjxl/djxl subprocesses and bulk decryption
    so the event loop keeps serving requests while one item is processed.
    '''
    async with _get_semaphore():
        return await asyncio.to_thread(fn, *args)