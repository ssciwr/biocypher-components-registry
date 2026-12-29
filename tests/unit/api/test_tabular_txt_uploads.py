"""Tabular TXT uses the same generation and reconciliation path as CSV/TSV."""

import gzip
import hashlib
import json
import os
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from src.api.app import create_app
from src.api.routers.dataset_uploads import _generate_and_reconcile
from src.core.dataset.examples import dataset_fields
from src.core.dataset.upload.capabilities import validate_entry_capability
from src.core.dataset.upload.errors import UploadSessionError
from src.core.dataset.upload.models import (
    UploadGenerationOptions,
    UploadInventoryEntry,
    UploadSession,
)
from src.core.dataset.upload.service import UploadSessionManager
from src.core.dataset.upload.tabular_text import validate_text_table
from src.core.validation import validate_dataset

SHARED_CASES = json.loads(
    (Path(__file__).parents[2] / "fixtures/tabular_txt/cases.json").read_text()
)


@pytest.mark.parametrize("case", SHARED_CASES, ids=lambda case: case["name"])
def test_shared_text_interpretation_fixtures(tmp_path, case):
    path = tmp_path / "table.txt"
    path.write_bytes(case["text"].encode())
    if case["valid"]:
        validate_text_table(path, case["format"], "table.txt")
    else:
        with pytest.raises(UploadSessionError):
            validate_text_table(path, case["format"], "table.txt")


@pytest.mark.parametrize("name", ["table.txt", "table.txt.gz"])
def test_compressed_txt_is_rejected_at_admission(name):
    entry = UploadInventoryEntry(
        entry_id="entry-1",
        relative_path=name,
        original_size=100,
        logical_format="tsv",
        artifact_mode="sample",
        compression="gzip",
        strategy="tsv-gzip-complete-rows-v1",
    )
    with pytest.raises(ValueError, match="Compressed TXT"):
        validate_entry_capability(entry)


def session_for(tmp_path, monkeypatch, backend, files, sample=False):
    monkeypatch.setenv(
        "PATH", f"{Path('.venv/bin').resolve()}{os.pathsep}{os.environ['PATH']}"
    )
    input_root = tmp_path / "input"
    entries = {}
    for index, (name, logical_format, contents) in enumerate(files):
        path = input_root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(contents)
        entry = UploadInventoryEntry(
            entry_id=f"entry-{index}",
            relative_path=name,
            logical_format=logical_format,
            original_size=len(contents) + (2_000_000 if sample else 0),
            artifact_mode="sample" if sample else "complete",
            strategy="fixture",
            original_sha256="b" * 64
            if sample
            else hashlib.sha256(contents).hexdigest(),
            artifact_sha256=hashlib.sha256(contents).hexdigest(),
            content_url=f"https://example.org/{name}",
        )
        entries[entry.entry_id] = entry
    return UploadSession(
        session_id="fixture",
        token_digest="unused",
        source_kind="folder" if len(files) > 1 else "file",
        source_name="Example",
        root=tmp_path,
        input_root=input_root,
        entries=entries,
        generation=UploadGenerationOptions(
            generator=backend,
            name="Example",
            description="A source table",
            license_value="CC0-1.0",
            url="https://example.org",
            creators=[{"name": "Example"}],
        ),
    )


@pytest.mark.parametrize("backend", ["croissant-baker", "native", "auto"])
@pytest.mark.parametrize("logical_format,delimiter", [("csv", ","), ("tsv", "\t")])
@pytest.mark.parametrize("sample", [False, True])
@pytest.mark.parametrize("bom", ["", "\ufeff"])
def test_txt_preserves_identity_and_examples(
    tmp_path, monkeypatch, backend, logical_format, delimiter, sample, bom
):
    raw = (
        bom
        + f'id{delimiter}ligand name{delimiter}empty\r\n0007{delimiter}"α{delimiter}line\nnext"{delimiter}\r\n'
    ).encode()
    session = session_for(
        tmp_path,
        monkeypatch,
        backend,
        [("nested/table.txt", logical_format, raw)],
        sample,
    )
    document, selected, warnings = _generate_and_reconcile(session)
    entry = next(iter(session.entries.values()))
    assert selected == ("croissant-baker" if backend == "auto" else backend)
    assert {f["name"]: f.get("examples") for f in dataset_fields(document)} == {
        "id": ["0007"],
        "ligand name": [f"α{delimiter}line\nnext"],
        "empty": None,
    }
    distribution = document["distribution"][0]
    assert distribution["name"] == "table.txt"
    assert distribution["contentUrl"] == "https://example.org/nested/table.txt"
    assert distribution["sha256"] == entry.original_sha256
    assert distribution["contentSize"] == str(entry.original_size)
    assert distribution["encodingFormat"] == (
        "text/csv" if logical_format == "csv" else "text/tab-separated-values"
    )
    assert (session.input_root / entry.generation_path).read_bytes() == raw
    assert "txt-upload-" not in json.dumps(document)
    assert not warnings
    validation = validate_dataset(document)
    assert validation.is_valid, validation.errors


@pytest.mark.parametrize("backend", ["croissant-baker", "native"])
def test_mixed_folder_aliases_do_not_collide(tmp_path, monkeypatch, backend):
    files = [
        ("table.txt", "tsv", b"id\tvalue\n01\ttext one\n"),
        ("nested/table.txt", "csv", b"id,value\n02,text two\n"),
        ("table.tsv", "tsv", b"id\tvalue\n03\ttsv\n"),
        ("table.csv", "csv", b"id,value\n04,csv\n"),
    ]
    session = session_for(tmp_path, monkeypatch, backend, files)
    document, _, _ = _generate_and_reconcile(session)
    assert {dist["contentUrl"] for dist in document["distribution"]} == {
        f"https://example.org/{name}" for name, _, _ in files
    }
    file_ids = {item["@id"]: item["contentUrl"] for item in document["distribution"]}
    fields = dataset_fields(document)
    assert {
        file_ids[f["source"]["fileObject"]["@id"]]: f["examples"][0]
        for f in fields
        if f["name"] == "value"
    } == {
        f"https://example.org/{name}": value
        for name, value in [
            ("table.txt", "text one"),
            ("nested/table.txt", "text two"),
            ("table.tsv", "tsv"),
            ("table.csv", "csv"),
        ]
    }
    validation = validate_dataset(document)
    assert validation.is_valid, validation.errors
    assert "txt-upload-" not in json.dumps(document)


def test_native_reconciliation_keeps_overlapping_file_and_record_ids(
    tmp_path, monkeypatch
):
    session = session_for(
        tmp_path,
        monkeypatch,
        "native",
        [
            ("table.txt", "tsv", b"id\tvalue\n01\tone\n"),
            ("file_0.csv", "csv", b"id,value\n02,two\n"),
        ],
    )
    document, _, _ = _generate_and_reconcile(session)
    file_ids = {item["@id"] for item in document["distribution"]}
    assert all(
        field["source"]["fileObject"]["@id"] in file_ids
        for field in dataset_fields(document)
    )
    assert validate_dataset(document).is_valid


@pytest.mark.parametrize(
    "raw",
    [
        b"prose\nmore prose\n",
        b"id,id\n1,2\n",
        b"id,note\n",
        b"id,note\n1,2,3\n",
        b'id,note\n1,"unfinished',
        b"id,note\n1,\xff\n",
        b"id,note\n1,\x00\n",
    ],
)
def test_txt_rejects_invalid_artifacts_before_generation(tmp_path, monkeypatch, raw):
    session = session_for(tmp_path, monkeypatch, "native", [("table.txt", "csv", raw)])
    monkeypatch.setattr(
        "src.api.routers.dataset_uploads.execute_dataset_request",
        lambda **kwargs: pytest.fail("Generator must not run"),
    )
    with pytest.raises(UploadSessionError, match="table.txt"):
        _generate_and_reconcile(session)
    assert next(iter(session.entries.values())).artifact_relative_path is None


def test_text_validation_uses_declared_delimiter(tmp_path):
    path = tmp_path / "table.txt"
    path.write_text("id\tvalue\n1\tone\n")
    with pytest.raises(UploadSessionError):
        validate_text_table(path, "csv", "table.txt")


@pytest.mark.parametrize("generation_fails", [False, True])
def test_txt_http_session_cleans_staged_files(tmp_path, monkeypatch, generation_fails):
    raw = b"id\tligand name\n0007\tExample\n"
    digest = hashlib.sha256(raw).hexdigest()
    manager = UploadSessionManager(scratch_root=tmp_path, require_tmpfs=False)
    manager.start()
    app = create_app(upload_session_manager=manager)
    if generation_fails:

        def fail_generation(*, request, **_kwargs):
            assert list(Path(request.input_path).rglob("*.tsv"))
            assert not list(Path(request.input_path).rglob("*.txt"))
            raise RuntimeError("Private generator diagnostic")

        monkeypatch.setattr(
            "src.api.routers.dataset_uploads.execute_dataset_request", fail_generation
        )
    with TestClient(app) as client:
        created = client.post(
            "/api/v1/metadata/upload-sessions",
            json={
                "source_kind": "file",
                "source_name": "Example",
                "entries": [
                    {
                        "entry_id": "entry-1",
                        "relative_path": "table.txt",
                        "original_size": len(raw),
                        "logical_format": "tsv",
                        "artifact_mode": "complete",
                        "strategy": "complete-file-v1",
                        "artifact_size": len(raw),
                    }
                ],
                "generation": {
                    "generator": "native",
                    "creators": [{"name": "Example"}],
                    "description": "Example table",
                    "license": "UNKNOWN",
                    "url": "https://example.org",
                },
            },
        )
        assert created.status_code == 201
        session = created.json()
        url = f"/api/v1/metadata/upload-sessions/{session['session_id']}"
        headers = {"Authorization": f"Bearer {session['token']}"}
        uploaded = client.put(
            url + "/artifacts/entry-1",
            content=raw,
            headers={
                **headers,
                "X-Artifact-SHA256": digest,
                "X-Original-SHA256": digest,
            },
        )
        assert uploaded.status_code == 200
        assert client.post(url + "/finalize", headers=headers).status_code == 202
        for _ in range(500):
            polled = client.get(url, headers=headers)
            if polled.json()["status"] in {"complete", "failed"}:
                break
            time.sleep(0.01)
        result = polled.json()
        assert result["status"] == ("failed" if generation_fails else "complete")
        assert not (tmp_path / session["session_id"]).exists()
        if generation_fails:
            assert "Private generator diagnostic" not in polled.text
        else:
            assert result["result"]["metadata"]["distribution"][0]["sha256"] == digest
            assert result["result"]["validation"]["is_valid"]


@pytest.mark.parametrize("backend", ["croissant-baker", "native"])
def test_mismatched_extension_keeps_original_identity(tmp_path, monkeypatch, backend):
    raw = b"id,name\n1,Alice\n"
    session = session_for(tmp_path, monkeypatch, backend, [("data.tsv", "csv", raw)])
    document, _, _ = _generate_and_reconcile(session)
    entry = next(iter(session.entries.values()))
    distribution = document["distribution"][0]
    assert distribution["name"] == "data.tsv"
    assert distribution["contentUrl"] == "https://example.org/data.tsv"
    assert distribution["encodingFormat"] == "text/csv"
    assert distribution["sha256"] == hashlib.sha256(raw).hexdigest()
    assert (session.input_root / entry.generation_path).read_bytes() == raw
    assert {field["name"] for field in dataset_fields(document)} == {"id", "name"}


def test_single_column_mismatch_is_supported(tmp_path, monkeypatch):
    raw = b"id\n1\n"
    session = session_for(tmp_path, monkeypatch, "native", [("data.tsv", "csv", raw)])
    document, _, _ = _generate_and_reconcile(session)
    assert [field["name"] for field in dataset_fields(document)] == ["id"]
    assert document["distribution"][0]["name"] == "data.tsv"
    assert document["distribution"][0]["sha256"] == hashlib.sha256(raw).hexdigest()


@pytest.mark.parametrize("name", ["data.tsv", "data.csv", "data.txt"])
@pytest.mark.parametrize("sample", [False, True])
def test_unnamed_column_is_descriptive_without_fabricated_extraction(
    tmp_path, monkeypatch, name, sample
):
    raw = b",RHEA_ID,DIRECTION,MASTER_ID,ID\n0,1,LR,1,P12345\n"
    session = session_for(tmp_path, monkeypatch, "auto", [(name, "csv", raw)], sample)
    document, selected, warnings = _generate_and_reconcile(session)
    entry = next(iter(session.entries.values()))
    assert selected == "native"
    fields = list(dataset_fields(document))
    assert [field["name"] for field in fields] == [
        "Unnamed_column_1",
        "RHEA_ID",
        "DIRECTION",
        "MASTER_ID",
        "ID",
    ]
    first = fields[0]
    assert "blank header" in first["description"]
    assert "placeholder" in first["description"]
    assert "extract" not in first["source"]
    assert fields[1]["source"]["extract"] == {"column": "RHEA_ID"}
    assert fields[1]["examples"] == ["1"]
    assert not any(
        "placeholder" in warning or "Column examples unavailable" in warning
        for warning in warnings
    )
    assert document["distribution"][0]["name"] == name
    assert document["distribution"][0]["sha256"] == entry.original_sha256
    assert (session.input_root / entry.generation_path).read_bytes() == raw
    validation = validate_dataset(document)
    assert validation.is_valid, validation.errors


def test_multiple_unnamed_columns_do_not_collide_with_source_header(
    tmp_path, monkeypatch
):
    raw = b",Unnamed_column_1,,value\n0,actual,2,ok\n"
    session = session_for(tmp_path, monkeypatch, "auto", [("data.csv", "csv", raw)])
    document, selected, _ = _generate_and_reconcile(session)
    assert selected == "native"
    fields = list(dataset_fields(document))
    assert [field["name"] for field in fields] == [
        "Unnamed_column_1_2",
        "Unnamed_column_1",
        "Unnamed_column_3",
        "value",
    ]
    assert "extract" not in fields[0]["source"]
    assert fields[1]["source"]["extract"] == {"column": "Unnamed_column_1"}
    assert "extract" not in fields[2]["source"]


def test_explicit_baker_does_not_invent_unnamed_column(tmp_path, monkeypatch):
    session = session_for(
        tmp_path, monkeypatch, "croissant-baker", [("data.csv", "csv", b",id\n0,1\n")]
    )
    with pytest.raises(UploadSessionError, match="native metadata generator"):
        _generate_and_reconcile(session)


def test_gzip_unnamed_column_uses_native_without_changing_content(
    tmp_path, monkeypatch
):
    raw = gzip.compress(b",id\n0,1\n", mtime=0)
    session = session_for(
        tmp_path, monkeypatch, "auto", [("data.csv.gz", "csv", raw)], sample=True
    )
    entry = next(iter(session.entries.values()))
    entry.compression = "gzip"
    document, selected, warnings = _generate_and_reconcile(session)
    assert selected == "native"
    fields = list(dataset_fields(document))
    assert [field["name"] for field in fields] == ["Unnamed_column_1", "id"]
    assert "extract" not in fields[0]["source"]
    assert fields[1]["source"]["extract"] == {"column": "id"}
    assert not any(
        "placeholder" in warning or "Column examples unavailable" in warning
        for warning in warnings
    )
    assert (session.input_root / entry.generation_path).read_bytes() == raw
    assert document["distribution"][0]["name"] == "data.csv.gz"
