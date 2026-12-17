"""Restore original source identity after generation from transient artifacts."""

from __future__ import annotations

import json
from copy import deepcopy
from pathlib import Path
from typing import Any
from urllib.parse import unquote, urlparse

from src.core.dataset.document import build_creator
from src.core.dataset.examples import dataset_fields
from src.core.dataset.upload.errors import UploadSessionError
from src.core.dataset.upload.limits import MAX_GENERATED_JSON_BYTES
from src.core.dataset.upload.models import UploadInventoryEntry, UploadSession
from src.core.dataset.upload.paths import normalize_relative_path
from src.core.shared.constants import (
    CROISSANT_1_0_CONTEXT,
    CROISSANT_CONFORMS_TO_URL,
)

_FILE_OBJECT_TYPES = {"FileObject", "cr:FileObject"}
_INLINE_SAMPLE_KEYS = {
    "examples",
    "sample",
    "samples",
    "sampleValues",
}
_SAMPLE_COUNT_KEYS = {
    "rowCount",
    "recordCount",
    "numberOfRecords",
}
_INTERNAL_FILE_KEYS = {
    "entryId",
    "artifactMode",
    "artifactSha256",
    "artifact_sha256",
    "strategy",
}


def reconcile_generated_metadata(
    document: dict[str, Any], session: UploadSession
) -> dict[str, Any]:
    """Reconcile every generated FileObject with exactly one original entry."""
    reconciled = deepcopy(document)
    _apply_upload_attribution(reconciled, session)
    reconciled["@context"] = deepcopy(CROISSANT_1_0_CONTEXT)
    reconciled["conformsTo"] = CROISSANT_CONFORMS_TO_URL
    bindings = match_generated_sources(reconciled, session)
    has_text_artifacts = any(
        source.artifact_relative_path is not None for source in session.entries.values()
    )
    for file_object, entry in bindings:
        if has_text_artifacts:
            _restore_upload_record_sets(reconciled, file_object, entry)
        file_object["name"] = Path(entry.relative_path).name
        file_object["contentUrl"] = entry.content_url or entry.relative_path
        file_object["contentSize"] = str(entry.original_size)
        file_object["sha256"] = entry.original_sha256
        from src.core.dataset.workbook_formats import WORKBOOK_MIMES

        logical_encoding = WORKBOOK_MIMES.get(entry.logical_format) or (
            "text/csv" if entry.logical_format == "csv" else "text/tab-separated-values"
        )
        file_object["encodingFormat"] = (
            [logical_encoding, "application/gzip"]
            if entry.compression == "gzip"
            else logical_encoding
        )
        for key in _INTERNAL_FILE_KEYS:
            file_object.pop(key, None)

    _remove_sample_only_values(
        reconciled,
        field_ids={id(field) for field in dataset_fields(reconciled)},
        remove_counts=any(
            entry.artifact_mode == "sample" for entry in session.entries.values()
        ),
    )
    _remove_private_values(reconciled, scratch=str(session.root))
    _validate_private_values(reconciled, session)
    encoded = json.dumps(reconciled, ensure_ascii=False).encode("utf-8")
    if len(encoded) > MAX_GENERATED_JSON_BYTES:
        raise UploadSessionError("Generated metadata exceeds the response size limit.")
    return reconciled


def _restore_upload_record_sets(
    document: dict[str, Any], file_object: dict[str, Any], entry: UploadInventoryEntry
) -> None:
    """Remove generator alias names while preserving references within each set."""
    file_id = file_object.get("@id")
    alias = Path(entry.generation_path).name
    original = Path(entry.relative_path).name
    record_sets = document.get("recordSet", [])
    if isinstance(record_sets, dict):
        record_sets = [record_sets]
    matched = [
        record_set
        for record_set in record_sets
        if any(
            field.get("source", {}).get("fileObject", {}).get("@id") == file_id
            for field in (
                record_set.get("field", [])
                if isinstance(record_set.get("field", []), list)
                else [record_set["field"]]
            )
        )
    ]
    for sheet_index, record_set in enumerate(matched):
        fields = record_set.get("field", [])
        if isinstance(fields, dict):
            fields = [fields]
        if not any(
            field.get("source", {}).get("fileObject", {}).get("@id") == file_id
            for field in fields
        ):
            continue
        old_id = record_set.get("@id")
        new_id = f"records_{entry.entry_id}" + (
            f"_{sheet_index}" if len(matched) > 1 else ""
        )

        _restore_record_set_values(record_set, old_id, new_id, alias, original)
        # Column names are data, and can contain whitespace or characters that
        # cannot appear in a Croissant ID. Positional IDs keep exact column names
        # and mappings intact without collisions from sanitizing similar names.
        for index, field in enumerate(fields):
            _restore_record_set_values(
                field, field.get("@id"), f"{new_id}/field_{index}", alias, original
            )
        if entry.artifact_relative_path is not None:
            record_set["name"] = Path(original).stem


def _restore_record_set_values(
    value: Any, old_id: Any, new_id: str, alias: str, original: str
) -> None:
    """Keep generated IDs and their local references in one entry namespace."""
    if isinstance(value, dict):
        for key, nested in value.items():
            if key == "fileObject":
                # FileObject IDs can equal a generator's record-set ID.
                # Only record/field IDs are being renamed here.
                continue
            if key == "@id" and isinstance(nested, str) and isinstance(old_id, str):
                if nested == old_id or nested.startswith(old_id + "/"):
                    value[key] = new_id + nested[len(old_id) :]
            elif key == "description" and isinstance(nested, str):
                value[key] = nested.replace(alias, original)
            else:
                _restore_record_set_values(nested, old_id, new_id, alias, original)
    elif isinstance(value, list):
        for item in value:
            _restore_record_set_values(item, old_id, new_id, alias, original)


def _apply_upload_attribution(document: dict[str, Any], session: UploadSession) -> None:
    """Replace generation inputs with the user's explicit attribution roles.

    Baker requires named generation inputs even when modification authorship is
    unknown. Those inputs are not evidence of authorship: only explicit Creator
    entries belong on this dataset; upstream authors belong on its parent.
    Legacy callers without role selections retain their generated attribution.
    """
    people = session.generation.creators
    if not any("role" in person for person in people):
        return
    attributed: dict[str, list[dict[str, Any]]] = {}
    for person in people:
        role = person.get("role", "creator")
        attributed.setdefault(role, []).append(
            build_creator(
                name=person["name"],
                creator_type=person.get("creator_type", "Person"),
                affiliation=person.get("affiliation") or "",
                email=person.get("email") or "",
                identifier=person.get("identifier") or "",
                url=person.get("url") or "",
            )
        )
    for role in ("creator", "publisher"):
        document.pop(role, None)
        if attributed.get(role):
            document[role] = attributed[role]
    if attributed.get("upstream_creator"):
        parent = document.get("prov:wasDerivedFrom")
        parent = dict(parent) if isinstance(parent, dict) else {}
        parent.update(
            {
                "@id": session.generation.source_url,
                "creator": attributed["upstream_creator"],
            }
        )
        document["prov:wasDerivedFrom"] = parent


def match_generated_sources(
    document: dict[str, Any], session: UploadSession
) -> list[tuple[dict[str, Any], UploadInventoryEntry]]:
    """Bind generated FileObjects to verified upload entries without mutation."""
    file_objects = _file_objects(document)
    if len(file_objects) != len(session.entries):
        raise UploadSessionError(
            "Generated metadata does not describe every source file exactly once."
        )

    unmatched = dict(session.entries)
    bindings = []
    for file_object in file_objects:
        entry = _match_entry(file_object, unmatched)
        unmatched.pop(entry.entry_id)
        bindings.append((file_object, entry))

    if unmatched:
        raise UploadSessionError("Generated metadata reconciliation is incomplete.")
    return bindings


def _file_objects(document: dict[str, Any]) -> list[dict[str, Any]]:
    distribution = document.get("distribution")
    if isinstance(distribution, dict):
        candidates = [distribution]
    elif isinstance(distribution, list):
        candidates = [item for item in distribution if isinstance(item, dict)]
    else:
        candidates = []
    return [item for item in candidates if _is_file_object(item)]


def _is_file_object(item: dict[str, Any]) -> bool:
    item_type = item.get("@type")
    if isinstance(item_type, list):
        return any(value in _FILE_OBJECT_TYPES for value in item_type)
    return item_type in _FILE_OBJECT_TYPES


def _match_entry(
    file_object: dict[str, Any], unmatched: dict[str, UploadInventoryEntry]
) -> UploadInventoryEntry:
    identity_values = [
        str(file_object.get("entryId") or ""),
        str(file_object.get("contentUrl") or ""),
        str(file_object.get("name") or ""),
        str(file_object.get("@id") or ""),
    ]
    for identity in identity_values:
        if identity in unmatched:
            return unmatched[identity]

    normalized_candidates: set[str] = set()
    for identity in identity_values[1:]:
        candidate = _candidate_path(identity)
        if candidate:
            normalized_candidates.add(candidate)
    exact = [
        entry
        for entry in unmatched.values()
        if entry.generation_path in normalized_candidates
    ]
    if len(exact) == 1:
        return exact[0]

    basename_candidates = {Path(value).name for value in normalized_candidates}
    by_basename = [
        entry
        for entry in unmatched.values()
        if Path(entry.relative_path).name in basename_candidates
    ]
    if len(by_basename) == 1:
        return by_basename[0]
    raise UploadSessionError("A generated FileObject cannot be matched unambiguously.")


def _candidate_path(value: str) -> str | None:
    if not value:
        return None
    parsed = urlparse(value)
    raw_path = unquote(parsed.path if parsed.scheme else value).lstrip("./")
    try:
        return normalize_relative_path(raw_path)
    except ValueError:
        return None


def _remove_sample_only_values(
    value: Any, *, remove_counts: bool, field_ids: set[int], in_context: bool = False
) -> None:
    if isinstance(value, dict):
        for key in value.copy():
            if not in_context and (
                (
                    key in _INLINE_SAMPLE_KEYS
                    and not (key == "examples" and id(value) in field_ids)
                )
                or (remove_counts and key in _SAMPLE_COUNT_KEYS)
            ):
                del value[key]
                continue
            _remove_sample_only_values(
                value[key],
                remove_counts=remove_counts,
                field_ids=field_ids,
                in_context=in_context or key == "@context",
            )
    elif isinstance(value, list):
        for item in value:
            _remove_sample_only_values(
                item,
                remove_counts=remove_counts,
                field_ids=field_ids,
                in_context=in_context,
            )


def _remove_private_values(value: Any, *, scratch: str) -> None:
    """Delete generator-created scratch and inline-data values before validation."""
    if isinstance(value, dict):
        for key in value.copy():
            nested = value[key]
            if isinstance(nested, str) and _is_private_value(nested, scratch):
                del value[key]
                continue
            _remove_private_values(nested, scratch=scratch)
    elif isinstance(value, list):
        value[:] = [
            item
            for item in value
            if not (isinstance(item, str) and _is_private_value(item, scratch))
        ]
        for item in value:
            _remove_private_values(item, scratch=scratch)


def _is_private_value(value: str, scratch: str) -> bool:
    return scratch in value or value.startswith(("file:", "data:"))


def _validate_private_values(document: dict[str, Any], session: UploadSession) -> None:
    artifact_hashes = {
        entry.artifact_sha256
        for entry in session.entries.values()
        if entry.artifact_sha256 and entry.artifact_sha256 != entry.original_sha256
    }
    scratch = str(session.root)
    _ensure_public_value(document, scratch=scratch, artifact_hashes=artifact_hashes)


def _ensure_public_value(
    value: Any, *, scratch: str, artifact_hashes: set[str]
) -> None:
    """Reject private values anywhere in a generated metadata tree."""
    if isinstance(value, dict):
        nested_values = value.values()
    elif isinstance(value, list):
        nested_values = value
    else:
        _ensure_public_string(value, scratch=scratch, artifact_hashes=artifact_hashes)
        return

    for nested in nested_values:
        _ensure_public_value(nested, scratch=scratch, artifact_hashes=artifact_hashes)


def _ensure_public_string(
    value: Any, *, scratch: str, artifact_hashes: set[str]
) -> None:
    """Reject one scratch URL, inline value, or transient artifact hash."""
    if not isinstance(value, str):
        return
    if _is_private_value(value, scratch):
        raise UploadSessionError("Generated metadata contains a private scratch value.")
    if value in artifact_hashes:
        raise UploadSessionError("Generated metadata contains an artifact identity.")
