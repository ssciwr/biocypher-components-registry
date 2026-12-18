"""Original tagged-record uploads use native metadata without sample statistics."""

import hashlib
import json

import pytest

from src.api.routers.dataset_uploads import _generate_and_reconcile
from src.core.dataset.examples import records
from src.core.dataset.upload.capabilities import validate_entry_capability
from src.core.dataset.upload.errors import UploadSessionError
from src.core.dataset.upload.models import (
    UploadGenerationOptions,
    UploadInventoryEntry,
    UploadSession,
)
from src.core.validation.dataset import validate_dataset

SOURCE = "ENTRY       RHEA:0001\nDEFINITION  preserve  spaces\nEQUATION    CHEBI:1 => CHEBI:2\nENZYME      1.2.3.4\n            2.3.4.5  \n///\n"


def make_session(tmp_path, backend="auto", sample=False):
    root = tmp_path / "input"
    root.mkdir()
    path = root / "rhea-reactions.txt"
    path.write_text(SOURCE)
    entry = UploadInventoryEntry(
        entry_id="entry-1",
        relative_path=path.name,
        logical_format="kegg",
        original_size=2_000_000 if sample else path.stat().st_size,
        artifact_mode="sample" if sample else "complete",
        strategy="kegg-complete-records-v1" if sample else "complete-file-v1",
        content_url="https://example.org/original/rhea-reactions.txt",
        original_sha256="a" * 64
        if sample
        else hashlib.sha256(path.read_bytes()).hexdigest(),
        artifact_sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
    )
    return UploadSession(
        session_id="test",
        token_digest="unused",
        source_kind="file",
        source_name=path.name,
        root=tmp_path,
        input_root=root,
        entries={entry.entry_id: entry},
        generation=UploadGenerationOptions(
            generator=backend,
            name="Rhea",
            description="Original KEGG reaction records",
            url="https://www.rhea-db.org/",
            license_value="CC-BY-4.0",
            dataset_version="131",
            date_published="2024-03-24",
            citation="https://doi.org/10.1093/nar/gkab1016",
            creators=[{"name": "Swiss-Prot Group", "creator_type": "Organization"}],
        ),
    )


@pytest.mark.parametrize("backend", ["auto", "native"])
@pytest.mark.parametrize("sample", [False, True])
def test_kegg_original_identity_and_metadata_only(tmp_path, backend, sample):
    session = make_session(tmp_path, backend, sample)
    entry = session.entries["entry-1"]
    validate_entry_capability(entry)
    document, selected, warnings = _generate_and_reconcile(session)
    assert selected == "native"
    assert not warnings
    distribution = document["distribution"][0]
    assert distribution["encodingFormat"] == "text/plain"
    assert distribution["name"] == "rhea-reactions.txt"
    assert distribution["sha256"] == entry.original_sha256
    assert distribution["contentSize"] == str(entry.original_size)
    assert distribution["contentUrl"] == entry.content_url
    assert records(document["creator"])[0]["@type"] == "sc:Organization"
    fields = document["recordSet"][0]["field"]
    assert {field["name"]: field.get("examples") for field in fields} == {
        "ENTRY": ["RHEA:0001"],
        "DEFINITION": ["preserve  spaces"],
        "EQUATION": ["CHEBI:1 => CHEBI:2"],
        "ENZYME": ["1.2.3.4\n2.3.4.5  "],
    }
    assert all("extract" not in field["source"] for field in fields)
    assert "data" not in document["recordSet"][0]
    assert not any(
        name in json.dumps(document)
        for name in [
            "rowCount",
            "totalRecords",
            "duplicateIdentifiers",
            "kegg-complete-records-v1",
        ]
    )
    assert (session.input_root / entry.generation_path).read_text() == SOURCE
    assert entry.artifact_relative_path is None
    result = validate_dataset(document)
    assert result.is_valid, result.errors


def test_kegg_cannot_be_silently_omitted_by_baker(tmp_path):
    with pytest.raises(UploadSessionError, match="requires the native"):
        _generate_and_reconcile(make_session(tmp_path, "croissant-baker"))


@pytest.mark.parametrize(
    "contents", [SOURCE[:-4], SOURCE.replace("RHEA:0001", "bad"), SOURCE + "///\n"]
)
def test_kegg_rejects_malformed_samples_before_generation(tmp_path, contents):
    session = make_session(tmp_path)
    (session.input_root / "rhea-reactions.txt").write_text(contents)
    with pytest.raises(UploadSessionError, match="Invalid KEGG"):
        _generate_and_reconcile(session)


@pytest.mark.parametrize(
    "filename,compression", [("rhea.csv", None), ("rhea.txt", "gzip")]
)
def test_kegg_requires_uncompressed_txt(tmp_path, filename, compression):
    entry = make_session(tmp_path).entries["entry-1"]
    entry.relative_path, entry.compression = filename, compression
    with pytest.raises(ValueError):
        validate_entry_capability(entry)
