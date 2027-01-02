"""Exec uvicorn with the env-configured port and worker count.

Distroless has no shell, so the old `sh -c ... ${STIRLING_ENGINE_PORT}` command
cannot expand. This launcher preserves the STIRLING_ENGINE_PORT /
STIRLING_ENGINE_WORKERS contract and then replaces itself with the venv's
uvicorn entrypoint. Arguments after the image name still override that command.
"""

import os
import sys

UVICORN = "/app/engine/.venv/bin/uvicorn"
ARGS = [
    UVICORN,
    "stirling.api.app:app",
    "--host",
    "0.0.0.0",
    "--port",
    os.environ.get("STIRLING_ENGINE_PORT") or "5001",
    "--workers",
    os.environ.get("STIRLING_ENGINE_WORKERS") or "4",
    # The backend reuses idle connections for 30s, so close them later than it does
    "--timeout-keep-alive",
    "65",
]

if __name__ == "__main__":
    command = sys.argv[1:]
    if command:
        os.execvp(command[0], command)
    os.execv(UVICORN, ARGS)
