"""Exercise the shared example stage with the real generation backends."""

from __future__ import annotations

import gzip
import hashlib
import os
from pathlib import Path

import pytest

from src.api.routers.dataset_uploads import _generate_and_reconcile
from src.core.dataset.examples import dataset_fields
from src.core.dataset.upload.models import (
    UploadGenerationOptions,
    UploadInventoryEntry,
    UploadSession,
)
from src.core.validation import validate_dataset


@pytest.mark.parametrize("backend", ["croissant-baker", "native", "auto"])
@pytest.mark.parametrize("logical_format", ["csv", "tsv"])
@pytest.mark.parametrize("compressed", [False, True])
@pytest.mark.parametrize("with_upstream", [False, True])
def test_backend_independent_upload_examples(
    tmp_path, monkeypatch, backend, logical_format, compressed, with_upstream
):
    monkeypatch.setenv(
        "PATH", f"{Path('.venv/bin').resolve()}{os.pathsep}{os.environ['PATH']}"
    )
    delimiter = "," if logical_format == "csv" else "\t"
    plain = (
        delimiter.join(["id", "flag", "blank", "text"])
        + "\n"
        + delimiter.join(["0007", "false", "", "α value"])
        + "\n"
    ).encode()
    artifact = gzip.compress(plain) if compressed else plain
    name = f"nested/data.{logical_format}" + (".gz" if compressed else "")
    input_root = tmp_path / "input"
    path = input_root / name
    path.parent.mkdir(parents=True)
    path.write_bytes(artifact)
    original_sha = "b" * 64 if compressed else hashlib.sha256(artifact).hexdigest()
    entry = UploadInventoryEntry(
        entry_id="entry-0",
        relative_path=name,
        original_size=len(artifact) + (100 if compressed else 0),
        logical_format=logical_format,
        artifact_mode="sample" if compressed else "complete",
        compression="gzip" if compressed else None,
        strategy="fixture",
        original_sha256=original_sha,
        artifact_sha256=hashlib.sha256(artifact).hexdigest(),
    )
    session = UploadSession(
        session_id="test",
        token_digest="unused",
        source_kind="file",
        source_name="Example",
        root=tmp_path,
        input_root=input_root,
        entries={entry.entry_id: entry},
        generation=UploadGenerationOptions(
            generator=backend,
            name="Example",
            description="Example source dataset",
            license_value="CC0-1.0",
            url="https://example.org/data",
            dataset_version="1.0.0",
            date_published="2026-12-15",
            creators=[
                {"name": "Jon", "role": "upstream_creator"},
                {"name": "Elias", "role": "publisher"},
            ]
            if with_upstream
            else [{"name": "Test Creator"}],
            source_url="https://example.org/parent" if with_upstream else None,
        ),
    )
    document, selected, warnings = _generate_and_reconcile(session)
    assert selected == ("croissant-baker" if backend == "auto" else backend)
    assert {f["name"]: f.get("examples") for f in dataset_fields(document)} == {
        "id": ["0007"],
        "flag": ["false"],
        "blank": None,
        "text": ["α value"],
    }
    if with_upstream:
        assert "creator" not in document
        assert document["publisher"] == [{"@type": "sc:Person", "name": "Elias"}]
        assert document["prov:wasDerivedFrom"] == {
            "@id": "https://example.org/parent",
            "creator": [{"@type": "sc:Person", "name": "Jon"}],
        }
    distribution = document["distribution"][0]
    assert distribution["sha256"] == original_sha
    assert distribution["contentSize"] == str(entry.original_size)
    assert distribution["contentUrl"] == name
    assert "examples" not in distribution
    assert not any("column examples" in warning.lower() for warning in warnings)
    validation = validate_dataset(document)
    if with_upstream:
        assert not validation.is_valid
        assert any("requires a creator" in error for error in validation.errors)
    else:
        assert validation.is_valid, validation.errors


@pytest.mark.parametrize(
    "people, source_url, message",
    [
        ([{"name": "Jon", "role": "upstream_creator"}], None, "require a parent"),
        ([{"name": "Jon", "role": "invalid"}], None, "Unsupported"),
        ([{"name": "Jon", "role": "upstream_creator"}], "file:///private", "HTTP"),
    ],
)
def test_upload_attribution_roles_require_a_valid_parent(people, source_url, message):
    from pydantic import ValidationError

    from src.api.schemas.dataset_uploads import UploadGenerationRequest

    with pytest.raises(ValidationError, match=message):
        UploadGenerationRequest(creators=people, source_url=source_url)
