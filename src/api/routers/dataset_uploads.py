"""Ephemeral, raw-body dataset upload and generation routes."""

from __future__ import annotations

import asyncio
import json
from dataclasses import asdict
from pathlib import Path
from typing import Annotated, Literal

from fastapi import (
    APIRouter,
    Depends,
    Header,
    HTTPException,
    Query,
    Request,
    Response,
    status,
)
from pydantic import TypeAdapter, ValidationError

from src.api.dependencies import get_upload_session_manager
from src.api.schemas.dataset_uploads import (
    UploadArtifactResponse,
    UploadDeleteResponse,
    UploadFinalizeAcceptedResponse,
    UploadFinalizeResponse,
    UploadSessionCreateRequest,
    UploadSessionCreateResponse,
    UploadSessionStatusResponse,
    WorkbookInspectionResponse,
    WorksheetInterpretation,
)
from src.api.schemas.metadata import MetadataValidationResponse
from src.core.dataset.backends.auto_select import select_generator
from src.core.dataset.examples import ExampleSource, add_field_examples
from src.core.dataset.request import GenerationRequest
from src.core.dataset.service import execute_request as execute_dataset_request
from src.core.dataset.upload.errors import UploadSessionError
from src.core.dataset.upload.limits import (
    MAX_ARTIFACT_BYTES,
    MAX_GENERATED_JSON_BYTES,
    SESSION_START_TTL_SECONDS,
)
from src.core.dataset.upload.models import (
    UploadGenerationOptions,
    UploadInventoryEntry,
    UploadSession,
    UploadSessionState,
)
from src.core.dataset.upload.reconciliation import (
    match_generated_sources,
    reconcile_generated_metadata,
)
from src.core.dataset.upload.service import UploadSessionManager
from src.core.validation import validate_dataset

router = APIRouter()
_NO_STORE = "no-store, max-age=0"


@router.post("/metadata/workbooks/inspect", response_model=WorkbookInspectionResponse)
async def inspect_uploaded_workbook(
    request: Request,
    response: Response,
    manager: Annotated[UploadSessionManager, Depends(get_upload_session_manager)],
    filename: str = Query(min_length=1, max_length=255),
    original_sha256: str = Header(alias="X-Original-SHA256"),
    interpretations: str = Header(default="[]", alias="X-Worksheet-Interpretations"),
) -> dict:
    """Inspect every sheet in bounded scratch, using the existing admission queue."""
    from src.core.dataset.workbook_process import run_workbook_operation

    session = None
    _no_store(response)
    try:
        if Path(filename).name != filename or len(interpretations) > 16_384:
            raise ValueError("Invalid workbook name or interpretation size.")
        choices = TypeAdapter(list[WorksheetInterpretation]).validate_json(
            interpretations
        )
        if len(choices) > 64:
            raise ValueError("A workbook supports at most 64 sheet interpretations.")
        length = int(request.headers.get("content-length", "-1"))
        if not 0 < length <= MAX_ARTIFACT_BYTES:
            raise UploadSessionError(
                "Excel inspection requires a complete workbook no larger than 1 MiB.",
                status_code=413,
            )
        logical_format = Path(filename).suffix.lower().lstrip(".")
        if logical_format not in {"xls", "xlsx", "xlsm"}:
            raise ValueError("Choose an XLS, XLSX or XLSM workbook.")
        entry = UploadInventoryEntry(
            entry_id="workbook",
            relative_path=filename,
            original_size=length,
            logical_format=logical_format,
            artifact_mode="complete",
            strategy="complete-file-v1",
            declared_artifact_size=length,
        )
        session, _ = await manager.create(
            source_kind="file",
            source_name=filename,
            entries=[entry],
            generation=UploadGenerationOptions(),
        )
        await manager.upload_artifact(
            session=session,
            entry_id=entry.entry_id,
            body=request.stream(),
            content_length=length,
            artifact_sha256=original_sha256,
            original_sha256=original_sha256,
        )

        async def inspect(current):
            try:
                task = asyncio.create_task(
                    asyncio.to_thread(
                        run_workbook_operation,
                        {
                            "operation": "inspect",
                            "path": str(current.input_root / filename),
                            "interpretations": [item.model_dump() for item in choices],
                        },
                        current.root,
                    )
                )
                try:
                    return await asyncio.shield(task)
                except asyncio.CancelledError:
                    await task
                    raise
            except ValueError as exc:
                return {"error": str(exc)}

        await manager.enqueue_generation(session, inspect)

        async def wait_result():
            while session.terminal_result is None:
                await asyncio.sleep(0.05)
            return session.terminal_result

        waiter = asyncio.create_task(wait_result())
        try:
            terminal = await asyncio.shield(waiter)
        except asyncio.CancelledError:
            await waiter
            raise
        result = terminal.value
        if terminal.error or not isinstance(result, dict):
            raise ValueError("Workbook inspection failed.")
        if result.get("error"):
            raise ValueError(result["error"])
        _no_store(response)
        return result
    except (UploadSessionError, ValueError, ValidationError) as exc:
        _raise_upload_http(exc)
    finally:
        if session is not None:
            await manager.destroy(session.session_id)


@router.post(
    "/metadata/upload-sessions",
    status_code=status.HTTP_201_CREATED,
    responses={
        429: {
            "description": "The session or scratch-byte admission limit is full.",
            "headers": {
                "Retry-After": {
                    "description": "Seconds before retrying admission.",
                    "schema": {"type": "integer"},
                }
            },
        },
    },
)
async def create_upload_session(
    payload: UploadSessionCreateRequest,
    response: Response,
    manager: Annotated[UploadSessionManager, Depends(get_upload_session_manager)],
) -> UploadSessionCreateResponse:
    """Create an in-memory session after validating its complete inventory."""
    _no_store(response)
    try:
        session, token = await manager.create(
            source_kind=payload.source_kind,
            source_name=payload.source_name,
            entries=[
                UploadInventoryEntry(
                    **entry.model_dump(exclude={"artifact_size"}),
                    declared_artifact_size=entry.artifact_size,
                )
                for entry in payload.entries
            ],
            generation=UploadGenerationOptions(
                generator=payload.generation.generator,
                validate=payload.generation.run_validation,
                name=payload.generation.name,
                description=payload.generation.description,
                url=payload.generation.url,
                license_value=payload.generation.license_value,
                citation=payload.generation.citation,
                dataset_version=payload.generation.dataset_version,
                date_published=payload.generation.date_published,
                creators=payload.generation.creators,
                source_url=payload.generation.source_url,
            ),
        )
    except (UploadSessionError, ValueError) as exc:
        _raise_upload_http(exc)
    return UploadSessionCreateResponse(
        session_id=session.session_id,
        token=token,
        max_artifact_bytes=MAX_ARTIFACT_BYTES,
        expires_in_seconds=SESSION_START_TTL_SECONDS,
    )


@router.put(
    "/metadata/upload-sessions/{session_id}/artifacts/{entry_id}",
    responses={
        400: {"description": "Invalid Content-Length or missing SHA-256 headers."},
        411: {"description": "Content-Length is required."},
        415: {"description": "Content-Encoding is not supported."},
    },
)
async def upload_artifact(
    session_id: str,
    entry_id: str,
    request: Request,
    response: Response,
    manager: Annotated[UploadSessionManager, Depends(get_upload_session_manager)],
    authorization: Annotated[str | None, Header()] = None,
    artifact_sha256: Annotated[str | None, Header(alias="X-Artifact-SHA256")] = None,
    original_sha256: Annotated[str | None, Header(alias="X-Original-SHA256")] = None,
) -> UploadArtifactResponse:
    """Receive one raw artifact body and verify its declared identity."""
    _no_store(response)
    session = _authorize(manager, session_id, authorization)
    if request.headers.get("content-encoding", "identity").lower() != "identity":
        raise HTTPException(415, "Content-Encoding is not supported.")
    content_length_value = request.headers.get("content-length")
    if content_length_value is None:
        raise HTTPException(411, "Content-Length is required.")
    try:
        content_length = int(content_length_value)
    except ValueError as exc:
        raise HTTPException(400, "Content-Length must be an integer.") from exc
    if not artifact_sha256 or not original_sha256:
        raise HTTPException(
            400, "Both artifact and original SHA-256 headers are required."
        )
    try:
        entry = await manager.upload_artifact(
            session=session,
            entry_id=entry_id,
            body=request.stream(),
            content_length=content_length,
            artifact_sha256=artifact_sha256,
            original_sha256=original_sha256,
        )
    except (UploadSessionError, ValueError) as exc:
        _raise_upload_http(exc)
    return UploadArtifactResponse(
        entry_id=entry.entry_id,
        artifact_size=entry.artifact_size,
        artifact_sha256=entry.artifact_sha256 or "",
        complete_entries=session.complete_entries,
        total_entries=len(session.entries),
    )


@router.post(
    "/metadata/upload-sessions/{session_id}/finalize",
    status_code=status.HTTP_202_ACCEPTED,
)
async def finalize_upload_session(
    session_id: str,
    response: Response,
    manager: Annotated[UploadSessionManager, Depends(get_upload_session_manager)],
    authorization: Annotated[str | None, Header()] = None,
) -> UploadFinalizeAcceptedResponse:
    """Idempotently enqueue generation and return immediately."""
    _no_store(response)
    session = _authorize(manager, session_id, authorization)
    try:

        async def generate(current: UploadSession) -> object:
            generated, generator_name, generation_warnings = await _run_generation(
                current
            )
            validation_result = await asyncio.to_thread(validate_dataset, generated)
            validation = MetadataValidationResponse.from_result(
                kind="dataset", result=validation_result
            )
            return UploadFinalizeResponse(
                metadata=generated,
                generator=generator_name,
                validation=validation,
                warnings=generation_warnings,
            ).model_dump(mode="json")

        await manager.enqueue_generation(session, generate)
        return UploadFinalizeAcceptedResponse(status=session.state.value)
    except (UploadSessionError, OSError, RuntimeError, ValueError) as exc:
        _raise_upload_http(exc)


@router.get("/metadata/upload-sessions/{session_id}")
async def get_upload_session_status(
    session_id: str,
    response: Response,
    manager: Annotated[UploadSessionManager, Depends(get_upload_session_manager)],
    authorization: Annotated[str | None, Header()] = None,
) -> UploadSessionStatusResponse:
    _no_store(response)
    session = _authorize(manager, session_id, authorization)
    result = session.terminal_result
    if result is not None:
        return UploadSessionStatusResponse(
            status=session.state.value,
            result=result.value,
            error=result.error,
        )
    response.headers["Retry-After"] = "1"
    return UploadSessionStatusResponse(status=session.state.value)


@router.delete(
    "/metadata/upload-sessions/{session_id}",
    responses={
        409: {"description": "Generation cannot be cancelled after finalization."}
    },
)
async def delete_upload_session(
    session_id: str,
    response: Response,
    manager: Annotated[UploadSessionManager, Depends(get_upload_session_manager)],
    authorization: Annotated[str | None, Header()] = None,
) -> UploadDeleteResponse:
    """Cancel a session and idempotently delete every scratch artifact."""
    _no_store(response)
    session = _authorize(manager, session_id, authorization)
    if session.state in {
        UploadSessionState.FINALIZE_QUEUED,
        UploadSessionState.PROCESSING,
    }:
        raise HTTPException(
            409, "Generation cannot be cancelled after finalization starts."
        )
    await manager.destroy(session_id)
    return UploadDeleteResponse()


def _generate_and_reconcile(
    session: UploadSession,
) -> tuple[dict[str, object], Literal["croissant-baker", "native"], list[str]]:
    from src.core.dataset.upload.tabular_text import prepare_text_artifacts

    prepare_text_artifacts(session)
    workbook_entries = [
        entry
        for entry in session.entries.values()
        if entry.logical_format in {"xls", "xlsx", "xlsm"}
    ]
    if workbook_entries and session.generation.generator == "native":
        raise UploadSessionError(
            "Excel generation requires Baker; Native does not support Excel."
        )
    output_path = session.root / "dataset.jsonld"
    # Baker's contract is directory-based. A single selected file is therefore
    # placed in its isolated input directory and uses the same backend path as
    # a folder selection; the browser still declares a one-entry inventory.
    input_path = session.input_root
    options = session.generation
    request = GenerationRequest(
        input_path=str(input_path),
        output_path=str(output_path),
        validate=False,
        name=options.name or session.source_name,
        description=options.description,
        url=options.url,
        license_value=options.license_value,
        citation=options.citation,
        dataset_version=options.dataset_version,
        date_published=options.date_published,
        creators=options.creators,
    )
    requested_generator = options.generator
    if requested_generator == "auto":
        selected, _ = select_generator(request)
        generator_name = selected.name
    else:
        generator_name = requested_generator
    if generator_name not in {"croissant-baker", "native"}:
        raise UploadSessionError("No supported generator was selected.")
    workbook_result = None
    try:
        if workbook_entries:
            from src.core.dataset.workbook_process import run_workbook_operation

            workbook_result = run_workbook_operation(
                {
                    "operation": "generate",
                    "input_root": str(session.input_root),
                    "entries": [
                        {
                            "path": entry.generation_path,
                            "interpretations": entry.worksheet_interpretations,
                        }
                        for entry in workbook_entries
                    ],
                    "generation": {**asdict(options), "name": request.name},
                },
                session.root,
            )
            from src.core.dataset.request import GenerationResult

            result = GenerationResult(
                output_path=str(output_path), document=workbook_result["document"]
            )
            generator_name = "croissant-baker"
        else:
            result = execute_dataset_request(request=request, generator=generator_name)
    except (RuntimeError, ValueError) as exc:
        raise UploadSessionError(
            "Dataset generation failed. Verify the selected source files and metadata."
        ) from exc
    document = result.document or _load_bounded_json(output_path)
    sources = {}
    for file_object, entry in match_generated_sources(document, session):
        file_id = file_object.get("@id")
        if isinstance(file_id, str):
            if file_id in sources:
                raise UploadSessionError("Generated FileObject IDs must be unique.")
            sources[file_id] = ExampleSource(
                path=session.input_root / entry.generation_path,
                delimiter="\t" if entry.logical_format == "tsv" else ",",
                compressed=entry.compression == "gzip",
                max_bytes=MAX_ARTIFACT_BYTES,
                workbook_field_examples=workbook_result["field_examples"]
                if workbook_result and entry.logical_format in {"xls", "xlsx", "xlsm"}
                else None,
            )
    example_warnings = add_field_examples(document, sources)
    reconciled = reconcile_generated_metadata(document, session)
    return reconciled, generator_name, [*result.warnings, *example_warnings]


async def _run_generation(
    session: UploadSession,
) -> tuple[dict[str, object], Literal["croissant-baker", "native"], list[str]]:
    """Keep the bounded child alive through cancellation, then permit cleanup."""
    task = asyncio.create_task(asyncio.to_thread(_generate_and_reconcile, session))
    try:
        return await asyncio.shield(task)
    except asyncio.CancelledError:
        try:
            await asyncio.shield(task)
        finally:
            raise


def _load_bounded_json(path: Path) -> dict[str, object]:
    size = path.stat().st_size
    if size > MAX_GENERATED_JSON_BYTES:
        raise UploadSessionError("Generated metadata exceeds the response size limit.")
    document = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(document, dict):
        raise UploadSessionError("The generator did not produce a JSON object.")
    return document


def _authorize(
    manager: UploadSessionManager, session_id: str, authorization: str | None
) -> UploadSession:
    token = _bearer_token(authorization)
    try:
        return manager.authorize(session_id, token)
    except UploadSessionError as exc:
        _raise_upload_http(exc)


def _bearer_token(authorization: str | None) -> str:
    prefix = "Bearer "
    return (
        authorization[len(prefix) :].strip()
        if authorization and authorization.startswith(prefix)
        else ""
    )


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = _NO_STORE
    response.headers["Pragma"] = "no-cache"


def _raise_upload_http(exc: Exception) -> None:
    status_code = exc.status_code if isinstance(exc, UploadSessionError) else 400
    headers = None
    if isinstance(exc, UploadSessionError) and exc.retry_after is not None:
        headers = {"Retry-After": str(exc.retry_after)}
    raise HTTPException(
        status_code=status_code,
        detail=str(exc),
        headers=headers,
    ) from exc
