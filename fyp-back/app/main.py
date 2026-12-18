from contextlib import asynccontextmanager
import logging

from asyncpg.exceptions import PostgresError
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

from app.api.router import api_router
from app.core.config import get_settings
from app.core.database import DatabaseConfigurationError
from app.services.meeting_recording_service import resume_unfinished_meeting_recordings

logger = logging.getLogger(__name__)


def create_app() -> FastAPI:
    settings = get_settings()

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        try:
            resumed_count = await resume_unfinished_meeting_recordings()
        except (DatabaseConfigurationError, SQLAlchemyError, PostgresError, OSError):
            logger.exception("Could not resume unfinished meeting recordings during startup.")
        else:
            if resumed_count:
                logger.info("Resumed %s unfinished meeting recording(s).", resumed_count)
        yield

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        debug=settings.debug,
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.include_router(api_router, prefix=settings.api_prefix)

    @app.exception_handler(DatabaseConfigurationError)
    async def database_configuration_error_handler(_, exc: DatabaseConfigurationError):
        return JSONResponse(
            status_code=503,
            content={
                "detail": str(exc),
                "hint": "Check DEVNEXUS_DATABASE_URL in your .env file.",
            },
        )

    @app.exception_handler(SQLAlchemyError)
    async def database_error_handler(_, __: SQLAlchemyError):
        return JSONResponse(
            status_code=503,
            content={
                "detail": "Database connection failed.",
                "hint": "Check your Supabase database host, password, and connection string.",
            },
        )

    @app.exception_handler(PostgresError)
    async def postgres_error_handler(_, exc: PostgresError):
        if "tenant/user" in str(exc).casefold() and "not found" in str(exc).casefold():
            return JSONResponse(
                status_code=503,
                content={
                    "detail": "Supabase rejected the configured database tenant or user.",
                    "hint": (
                        "Copy a fresh connection string from the same Supabase project and "
                        "update DEVNEXUS_DATABASE_URL. Ensure its pooler host and username "
                        "(usually postgres.<project-ref>) belong to that same project, then "
                        "restart the API."
                    ),
                },
            )

        return JSONResponse(
            status_code=503,
            content={
                "detail": "Database connection failed.",
                "hint": (
                    "Copy a fresh Session pooler connection string from Supabase "
                    "and set it as DEVNEXUS_DATABASE_URL."
                ),
            },
        )

    @app.exception_handler(OSError)
    async def network_error_handler(_, __: OSError):
        return JSONResponse(
            status_code=503,
            content={
                "detail": "Database network connection failed.",
                "hint": "Check whether your Supabase direct database host resolves, or use the Session pooler connection string.",
            },
        )

    return app


app = create_app()
