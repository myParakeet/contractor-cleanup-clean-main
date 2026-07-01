"""Server launcher for `contractor-cleanup ui`."""

from __future__ import annotations

import threading
import webbrowser

import uvicorn

from contractor_cleanup.ui.api import create_app


def run_ui(port: int = 7321, no_open: bool = False) -> int:
    """Run the local FastAPI server and optionally open the browser."""
    host = "127.0.0.1"
    url = f"http://{host}:{port}"
    if not no_open:
        threading.Timer(0.75, lambda: webbrowser.open(url)).start()
    uvicorn.run(create_app(), host=host, port=port, log_level="info")
    return 0
