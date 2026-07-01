"""FastAPI application for the local Contractor Cleanup UI."""

from __future__ import annotations

from importlib import metadata
from pathlib import Path
import re
import subprocess
import sys
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from pydantic import BaseModel, Field

from contractor_cleanup.ui.services import (
    BulkReviewConflictError,
    RunManager,
    RunStateConflictError,
    UiPaths,
    apply_bulk_review_decisions,
    export_review_decisions,
    finalize_unique_contractors,
    list_config_snapshots,
    list_run_artifacts,
    list_runs,
    load_config_bundle,
    profile_source,
    python_subprocess_env,
    delete_review_decision,
    read_artifact_csv,
    read_cluster,
    read_pair_context,
    read_review_decisions,
    read_review_queue,
    read_table,
    reveal_in_folder,
    preview_bulk_review_decisions,
    restore_config_snapshot,
    save_config_bundle,
    save_review_decision,
    source_info,
    summarize_run,
    review_workbench_summary,
)


LOCAL_HOST_RE = re.compile(r"^(?:127\.0\.0\.1|localhost|testserver)(?::\d+)?$", re.IGNORECASE)
LOCAL_ORIGIN_RE = re.compile(r"^https?://(?:127\.0\.0\.1|localhost|testserver)(?::\d+)?$", re.IGNORECASE)
STATE_CHANGING_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


class ConfigUpdate(BaseModel):
    files: dict[str, dict[str, Any]]


class RunCreate(BaseModel):
    label: str = Field(default="")
    limit_rows: int | None = Field(default=None, ge=1)
    encoding: str | None = None
    source_path: str | None = None


class ReviewDecisionIn(BaseModel):
    action: str
    note: str = ""
    reviewer: str | None = None
    reviewer_email: str | None = None
    field_overrides: dict[str, str] = Field(default_factory=dict)


class BulkReviewIn(BaseModel):
    lane_id: str
    action: str
    note: str = ""
    reviewer: str | None = None
    reviewer_email: str | None = None
    expected_count: int | None = Field(default=None, ge=0)
    expected_hash: str | None = None
    limit: int = Field(default=25, ge=1, le=100)


class RevealRequest(BaseModel):
    path: str


def _version() -> str:
    try:
        return metadata.version("contractor-cleanup")
    except metadata.PackageNotFoundError:
        return "0.1.0"


def _static_dir() -> Path:
    return Path(__file__).resolve().parent / "static"


def _allowed_local_origin(origin: str | None) -> bool:
    if not origin:
        return True
    return LOCAL_ORIGIN_RE.fullmatch(origin.strip()) is not None


def _allowed_local_host(host: str | None) -> bool:
    if not host:
        return True
    return LOCAL_HOST_RE.fullmatch(host.strip()) is not None


def create_app(project_root: Path | str | None = None) -> FastAPI:
    """Create the UI API app.

    `project_root` is injectable so endpoint tests can use tiny temp projects
    rather than the real raw data folder.
    """

    paths = UiPaths.from_root(project_root)
    manager = RunManager(paths)
    app = FastAPI(title="DOE Contractor Cleanup UI", version=_version())
    app.state.ui_paths = paths
    app.state.run_manager = manager
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def local_browser_guard(request: Request, call_next):
        if not _allowed_local_host(request.headers.get("host")):
            return JSONResponse({"detail": "Invalid Host header."}, status_code=400)
        if request.method.upper() in STATE_CHANGING_METHODS and not _allowed_local_origin(request.headers.get("origin")):
            return JSONResponse({"detail": "Invalid Origin header."}, status_code=403)
        return await call_next(request)

    def run_dir_or_404(run_id: str) -> Path:
        try:
            return paths.run_dir(run_id)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Unknown run: {run_id}") from exc

    @app.get("/api/health")
    def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "version": _version(),
            "python_version": sys.version.split()[0],
        }

    @app.get("/api/source")
    def get_source() -> dict[str, Any]:
        return source_info(paths)

    @app.post("/api/source/profile")
    def post_profile(encoding: str | None = None) -> dict[str, Any]:
        source = paths.selected_source()
        if not source.exists():
            raise HTTPException(status_code=404, detail="No source CSV was found.")
        command = [
            sys.executable,
            "-m",
            "contractor_cleanup",
            "profile",
            "--input",
            str(source),
        ]
        if encoding:
            command.extend(["--encoding", encoding])
        result = subprocess.run(
            command,
            cwd=paths.root,
            env=python_subprocess_env(),
            text=True,
            capture_output=True,
            check=False,
        )
        if result.returncode != 0:
            raise HTTPException(
                status_code=500,
                detail={
                    "message": "Profile command failed.",
                    "stderr": result.stderr,
                    "stdout": result.stdout,
                    "command": subprocess.list2cmdline(command),
                },
            )
        return {
            **profile_source(paths, encoding=encoding),
            "command": subprocess.list2cmdline(command),
            "stdout": result.stdout,
            "stderr": result.stderr,
        }

    @app.get("/api/config")
    def get_config() -> dict[str, Any]:
        try:
            return load_config_bundle(paths)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.put("/api/config")
    def put_config(update: ConfigUpdate) -> dict[str, Any]:
        try:
            return save_config_bundle(paths, update.files)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.get("/api/config/snapshots")
    def get_config_snapshots() -> dict[str, Any]:
        return list_config_snapshots(paths)

    @app.post("/api/config/snapshots/{snapshot_id}/restore")
    def post_config_snapshot_restore(snapshot_id: str) -> dict[str, Any]:
        try:
            return restore_config_snapshot(paths, snapshot_id)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Unknown config snapshot: {snapshot_id}") from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.get("/api/runs")
    def get_runs() -> list[dict[str, Any]]:
        return list_runs(paths, manager.running_ids())

    @app.post("/api/runs/preview")
    def post_run_preview(body: RunCreate) -> dict[str, Any]:
        try:
            return manager.preview_run(
                label=body.label,
                limit_rows=body.limit_rows,
                encoding=body.encoding,
                source_path=body.source_path,
            )
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except FileExistsError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @app.get("/api/runs/compare")
    def compare_runs(left_id: str = Query(...), right_id: str = Query(...)) -> dict[str, Any]:
        left = summarize_run(run_dir_or_404(left_id), running=left_id in manager.running_ids())
        right = summarize_run(run_dir_or_404(right_id), running=right_id in manager.running_ids())
        metrics = [
            "source_row_count",
            "clean_row_count",
            "review_count",
            "auto_duplicate_edges",
            "warnings_count",
            "auto_merge_percent",
        ]
        deltas = {
            metric: (right.get(metric) or 0) - (left.get(metric) or 0)
            for metric in metrics
        }
        left_match_counts = left.get("match_decision_counts", {})
        right_match_counts = right.get("match_decision_counts", {})
        reasons = sorted(set(left_match_counts) | set(right_match_counts))
        decision_reason_deltas = {
            reason: right_match_counts.get(reason, 0) - left_match_counts.get(reason, 0)
            for reason in reasons
        }
        return {"left": left, "right": right, "deltas": deltas, "decision_deltas": decision_reason_deltas}

    @app.post("/api/runs")
    def post_run(body: RunCreate) -> dict[str, Any]:
        try:
            return manager.start_run(
                label=body.label,
                limit_rows=body.limit_rows,
                encoding=body.encoding,
                source_path=body.source_path,
            )
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except FileExistsError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @app.post("/api/runs/{run_id}/cancel")
    def cancel_run(run_id: str) -> dict[str, Any]:
        return {"cancelled": manager.cancel_run(run_id)}

    @app.get("/api/runs/{run_id}")
    def get_run(run_id: str) -> dict[str, Any]:
        return summarize_run(run_dir_or_404(run_id), running=run_id in manager.running_ids())

    @app.get("/api/runs/{run_id}/artifacts")
    def get_run_artifacts(run_id: str) -> dict[str, Any]:
        return list_run_artifacts(run_dir_or_404(run_id))

    @app.get("/api/runs/{run_id}/artifacts/{artifact_name}/rows")
    def get_run_artifact_rows(
        run_id: str,
        artifact_name: str,
        page: int = 1,
        page_size: int = 100,
        sort_by: str | None = None,
        sort_dir: str = "asc",
        q: str | None = None,
    ) -> dict[str, Any]:
        try:
            return read_artifact_csv(
                run_dir_or_404(run_id),
                artifact_name,
                page=page,
                page_size=page_size,
                sort_by=sort_by,
                sort_dir=sort_dir,
                q=q,
            )
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/runs/{run_id}/clean")
    def get_clean(
        run_id: str,
        page: int = 1,
        page_size: int = 100,
        sort_by: str | None = None,
        sort_dir: str = "asc",
        q: str | None = None,
    ) -> dict[str, Any]:
        return read_table(
            run_dir_or_404(run_id),
            "clean_contractors.csv",
            page=page,
            page_size=page_size,
            sort_by=sort_by,
            sort_dir=sort_dir,
            q=q,
        )

    @app.get("/api/runs/{run_id}/review-queue")
    def get_review_queue(
        run_id: str,
        page: int = 1,
        page_size: int = 100,
        sort_by: str | None = None,
        sort_dir: str = "desc",
        q: str | None = None,
        decision_reason: str | None = None,
        probability_min: float | None = None,
        probability_max: float | None = None,
        hard_conflict: bool | None = None,
        has_phone: bool | None = None,
        zip_code: str | None = None,
        status: str | None = None,
    ) -> dict[str, Any]:
        return read_review_queue(
            run_dir_or_404(run_id),
            page=page,
            page_size=page_size,
            sort_by=sort_by,
            sort_dir=sort_dir,
            q=q,
            decision_reason=decision_reason,
            probability_min=probability_min,
            probability_max=probability_max,
            hard_conflict=hard_conflict,
            has_phone=has_phone,
            zip_code=zip_code,
            status=status,
        )

    @app.get("/api/runs/{run_id}/review-workbench")
    def get_review_workbench(run_id: str) -> dict[str, Any]:
        return review_workbench_summary(run_dir_or_404(run_id), running=run_id in manager.running_ids())

    @app.post("/api/runs/{run_id}/review-workbench/bulk-preview")
    def post_bulk_review_preview(run_id: str, body: BulkReviewIn) -> dict[str, Any]:
        try:
            return preview_bulk_review_decisions(
                run_dir_or_404(run_id),
                lane_id=body.lane_id,
                action=body.action,
                note=body.note,
                reviewer_email=body.reviewer_email or body.reviewer or "",
                limit=body.limit,
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.post("/api/runs/{run_id}/review-workbench/bulk-apply")
    def post_bulk_review_apply(run_id: str, body: BulkReviewIn) -> dict[str, Any]:
        if body.expected_count is None:
            raise HTTPException(status_code=422, detail="expected_count from bulk preview is required before applying decisions.")
        if not body.expected_hash:
            raise HTTPException(status_code=422, detail="expected_hash from bulk preview is required before applying decisions.")
        try:
            return apply_bulk_review_decisions(
                run_dir_or_404(run_id),
                lane_id=body.lane_id,
                action=body.action,
                note=body.note,
                reviewer_email=body.reviewer_email or body.reviewer or "",
                expected_count=body.expected_count,
                expected_hash=body.expected_hash,
            )
        except BulkReviewConflictError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except RunStateConflictError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.get("/api/runs/{run_id}/clusters")
    def get_clusters(
        run_id: str,
        page: int = 1,
        page_size: int = 100,
        sort_by: str | None = None,
        sort_dir: str = "asc",
        q: str | None = None,
    ) -> dict[str, Any]:
        return read_table(
            run_dir_or_404(run_id),
            "cluster_summary.csv",
            page=page,
            page_size=page_size,
            sort_by=sort_by,
            sort_dir=sort_dir,
            q=q,
        )

    @app.get("/api/runs/{run_id}/cluster/{canonical_id}")
    def get_cluster(run_id: str, canonical_id: str) -> dict[str, Any]:
        return read_cluster(run_dir_or_404(run_id), canonical_id)

    @app.get("/api/runs/{run_id}/review-queue/{edge_id}/context")
    def get_review_pair_context(run_id: str, edge_id: str) -> dict[str, Any]:
        try:
            return read_pair_context(run_dir_or_404(run_id), edge_id)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.websocket("/api/runs/{run_id}/log")
    async def run_log(websocket: WebSocket, run_id: str) -> None:
        if not _allowed_local_origin(websocket.headers.get("origin")):
            await websocket.close(code=1008)
            return
        try:
            paths.run_path(run_id)
        except FileNotFoundError:
            await websocket.close(code=1008)
            return
        await websocket.accept()
        try:
            async for message in manager.stream_log(run_id):
                await websocket.send_json(message)
            await websocket.close(code=1000)
        except WebSocketDisconnect:
            return

    @app.get("/api/review-decisions/{run_id}")
    def get_review_decisions(run_id: str) -> dict[str, Any]:
        decisions = read_review_decisions(run_dir_or_404(run_id))
        return {"run_id": run_id, "decisions": decisions, "count": len(decisions)}

    @app.put("/api/review-decisions/{run_id}/{edge_id}")
    def put_review_decision(run_id: str, edge_id: str, body: ReviewDecisionIn) -> dict[str, Any]:
        try:
            return save_review_decision(
                run_dir_or_404(run_id),
                edge_id,
                action=body.action,
                note=body.note,
                reviewer_email=body.reviewer_email or body.reviewer or "",
                field_overrides=body.field_overrides,
            )
        except RunStateConflictError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.delete("/api/review-decisions/{run_id}/{edge_id}")
    def delete_decision(run_id: str, edge_id: str) -> dict[str, Any]:
        try:
            return delete_review_decision(run_dir_or_404(run_id), edge_id)
        except RunStateConflictError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @app.post("/api/review-decisions/{run_id}/export")
    def post_review_export(run_id: str) -> dict[str, Any]:
        try:
            return export_review_decisions(run_dir_or_404(run_id))
        except RunStateConflictError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

    @app.post("/api/runs/{run_id}/finalize")
    def post_finalize_run(run_id: str) -> dict[str, Any]:
        try:
            return finalize_unique_contractors(run_dir_or_404(run_id))
        except RunStateConflictError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.post("/api/reveal")
    def post_reveal(body: RevealRequest) -> dict[str, Any]:
        try:
            return reveal_in_folder(body.path, allowed_root=paths.root)
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @app.get("/")
    @app.get("/{full_path:path}")
    def spa(full_path: str = ""):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="Not found")
        static = _static_dir()
        candidate = (static / full_path).resolve()
        if static.exists() and static in candidate.parents and candidate.is_file():
            return FileResponse(candidate)
        index = static / "index.html"
        if index.exists():
            return FileResponse(index)
        return HTMLResponse(
            """
            <!doctype html>
            <html>
              <head><title>DOE Contractor Cleanup</title></head>
              <body>
                <h1>DOE Contractor Cleanup UI</h1>
                <p>The frontend has not been built yet. Run npm run build in the frontend folder.</p>
              </body>
            </html>
            """,
            status_code=200,
        )

    return app


app = create_app()
