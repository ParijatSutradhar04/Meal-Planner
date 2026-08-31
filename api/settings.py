"""Environment configuration for the FastAPI backend.

DATABASE_URL must point at Supabase's *transaction pooler* (port 6543,
Supavisor) — not the direct/session port 5432 — because each cold
serverless function instance opens its own tiny connection pool, and the
session pooler exhausts Supabase's connection cap quickly under that
pattern. See api/db.py for the pool settings that pair with this.

This module never reads or exposes a Supabase anon/service key: the backend
authenticates to Postgres directly with DATABASE_URL, and the browser never
talks to Supabase at all (see the "no auth / private link" decision in the
project plan).
"""

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    database_url: str
    allowed_origins: str = "http://localhost:5173"

    @property
    def allowed_origins_list(self) -> list[str]:
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]

    class Config:
        env_file = ".env"


settings = Settings()
