"""Lazy, module-level asyncpg connection pool.

Kept deliberately tiny (min_size=0, max_size=1) because Vercel scales this
function by spawning additional instances rather than additional threads
within one instance — a larger per-instance pool would multiply across
instances and exhaust Supabase's connection cap. The pool is created once
per warm instance and reused across requests; a cold instance pays the
connection-setup cost on its first request only.

statement_cache_size=0 is required because Supabase's transaction pooler
(Supavisor, port 6543) is incompatible with asyncpg's server-side prepared
statement caching — leaving the default on causes intermittent
"prepared statement does not exist" errors under pooling.
"""

import asyncpg

# Unqualified import (not `from .settings import settings`): Vercel's Python
# runtime executes api/index.py directly with api/ on sys.path, not as part
# of a package, so relative imports would fail in production even though
# they'd work under `uvicorn api.index:app` from the repo root. Using plain
# module-name imports everywhere in api/ keeps local dev and Vercel
# behaving identically — see the "local dev" note in the deploy guide for
# the matching `cd api && uvicorn index:app` invocation.
from settings import settings

_pool: asyncpg.Pool | None = None


async def get_pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        _pool = await asyncpg.create_pool(
            dsn=settings.database_url,
            min_size=0,
            max_size=1,
            statement_cache_size=0,
            ssl="require",
        )
    return _pool


async def get_conn():
    """FastAPI dependency: yields a connection acquired from the pool."""
    pool = await get_pool()
    async with pool.acquire() as conn:
        yield conn
