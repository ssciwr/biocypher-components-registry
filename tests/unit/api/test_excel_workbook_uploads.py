"""Workbook completeness, source identity and sheet-bound examples."""

import hashlib
import json
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient

from src.api.app import create_app
from src.api.routers.dataset_uploads import _generate_and_reconcile
from src.core.dataset.examples import dataset_fields
from src.core.dataset.upload.capabilities import validate_capability
from src.core.dataset.upload.errors import UploadSessionError
from src.core.dataset.upload.models import (
    UploadGenerationOptions,
    UploadInventoryEntry,
    UploadSession,
)
from src.core.dataset.upload.service import UploadSessionManager
from src.core.dataset.workbooks import inspect_workbook
from src.core.validation import validate_dataset


def make_book(path, irregular=False, extra=False, sparse=False):
    book = openpyxl.Workbook()
    sheet = book.active
    sheet.title = "Interactions"
    sheet.append(["id", "name", None] if irregular else ["id", "name", "rare"])
    sheet.append(["0007", "alpha", "extra" if irregular else None])
    if sparse:
        for index in range(1200):
            sheet.append([str(index), "repeat", None])
        sheet.append(["last", "tail", "late example"])
    for name, value in [("Complexes", "complex"), ("Links", "link")]:
        sheet = book.create_sheet(name)
        sheet.append(["id", "name"])
        sheet.append([name, value])
    if extra:
        sheet = book.create_sheet("Hidden")
        sheet.append(["id", "name"])
        sheet.append(["hidden", "hidden example"])
        sheet.sheet_state = "hidden"
        book.create_sheet("Empty")
        book.create_sheet("Notes").append(["A note without a table"])
    book.save(path)
    book.close()
    return path


def session_for(tmp_path, path, choices=None, backend="auto", text=False):
    root = tmp_path / "session"
    inputs = root / "input"
    inputs.mkdir(parents=True)
    data = path.read_bytes()
    sha = hashlib.sha256(data).hexdigest()
    (inputs / path.name).write_bytes(data)
    entry = UploadInventoryEntry(
        entry_id="entry-1",
        relative_path=path.name,
        original_size=len(data),
        logical_format=path.suffix.lstrip("."),
        artifact_mode="complete",
        strategy="complete-file-v1",
        original_sha256=sha,
        artifact_sha256=sha,
        worksheet_interpretations=choices or [],
    )
    entries = {entry.entry_id: entry}
    if text:
        data = b"id,name\n0001,text example\n"
        (inputs / "table.txt").write_bytes(data)
        sha = hashlib.sha256(data).hexdigest()
        entries["entry-2"] = UploadInventoryEntry(
            entry_id="entry-2",
            relative_path="table.txt",
            original_size=len(data),
            logical_format="csv",
            artifact_mode="complete",
            strategy="complete-file-v1",
            original_sha256=sha,
            artifact_sha256=sha,
        )
    return UploadSession(
        session_id="test",
        token_digest="unused",
        source_kind="folder" if text else "file",
        source_name="Workbook",
        root=root,
        input_root=inputs,
        entries=entries,
        generation=UploadGenerationOptions(
            generator=backend,
            name="Workbook",
            description="A workbook",
            url="https://example.org",
            license_value="License unspecified",
            dataset_version="1.0.0",
            date_published="2026-12-17",
            creators=[{"name": "Example"}],
        ),
    )


def test_irregular_sheet_requires_explicit_review_and_keeps_all_sheets(tmp_path):
    path = make_book(tmp_path / "book.xlsx", irregular=True, extra=True)
    original = path.read_bytes()
    result = inspect_workbook(path)
    assert not result["complete"]
    assert {s["name"] for s in result["sheets"]} == {
        "Interactions",
        "Complexes",
        "Links",
        "Hidden",
        "Empty",
        "Notes",
    }
    assert result["sheets"][0]["status"] == "needs_review"
    choices = [
        {
            "sheet": "Interactions",
            "kind": "table",
            "header_row": 1,
            "generate_blank_headers": True,
        },
        {"sheet": "Notes", "kind": "non_tabular"},
    ]
    result = inspect_workbook(path, choices)
    assert result["complete"]
    assert result["sheets"][0]["columns"][2]["generated"]
    assert result["sheets"][0]["columns"][2]["original_header"] == ""
    assert result["sheets"][0]["columns"][2]["example"] == "extra"
    assert path.read_bytes() == original


@pytest.mark.parametrize("extension", ["xlsx", "xlsm"])
@pytest.mark.parametrize("text", [False, True])
def test_full_workbook_generation_and_shared_examples(tmp_path, extension, text):
    path = make_book(
        tmp_path / f"book.{extension}", irregular=True, extra=True, sparse=True
    )
    choices = [
        {
            "sheet": "Interactions",
            "kind": "table",
            "header_row": 1,
            "generate_blank_headers": True,
        },
        {"sheet": "Notes", "kind": "non_tabular"},
    ]
    session = session_for(tmp_path, path, choices, text=text)
    document, selected, warnings = _generate_and_reconcile(session)
    assert selected == "croissant-baker"
    assert not warnings
    assert len(document["distribution"]) == (2 if text else 1)
    assert len(document["recordSet"]) == (5 if text else 4)
    assert {sheet["name"] for sheet in document["hasPart"]} == {
        "Interactions",
        "Complexes",
        "Links",
        "Hidden",
        "Empty",
        "Notes",
    }
    by_sheet = {
        record["name"]: {
            field["name"]: field.get("examples") for field in record["field"]
        }
        for record in document["recordSet"]
    }
    assert by_sheet["Interactions"]["id"] == ["0007"]
    assert by_sheet["Complexes"]["name"] == ["complex"]
    assert by_sheet["Links"]["name"] == ["link"]
    assert by_sheet["Hidden"]["name"] == ["hidden example"]
    distribution = next(
        item for item in document["distribution"] if item["name"] == path.name
    )
    assert distribution["sha256"] == hashlib.sha256(path.read_bytes()).hexdigest()
    assert distribution["contentSize"] == str(path.stat().st_size)
    assert (
        "excel" in distribution["encodingFormat"]
        or "spreadsheetml" in distribution["encodingFormat"]
    )
    assert "txt-upload-" not in json.dumps(document)
    assert str(tmp_path) not in json.dumps(document)
    assert all(
        field["source"]["fileObject"]["@id"]
        in {file["@id"] for file in document["distribution"]}
        for field in dataset_fields(document)
    )
    validation = validate_dataset(document)
    assert validation.is_valid, validation.errors


def test_sparse_values_beyond_schema_scan_are_kept_without_exact_row_claim(tmp_path):
    path = make_book(tmp_path / "sparse.xlsx", sparse=True)
    report = inspect_workbook(path)
    sheet = report["sheets"][0]
    assert sheet["columns"][2]["example"] == "late example"
    assert sheet["row_count_is_exact"] is False
    document, _, _ = _generate_and_reconcile(session_for(tmp_path, path))
    record = next(
        item for item in document["recordSet"] if item["name"] == "Interactions"
    )
    assert record["field"][2]["examples"] == ["late example"]


def test_legacy_xls_uses_baker_and_all_tables(tmp_path):
    path = Path("tests/fixtures/workbooks/three_tables.xls").resolve()
    document, _, warnings = _generate_and_reconcile(session_for(tmp_path, path))
    assert not warnings
    assert len(document["recordSet"]) == 3
    assert len(document["hasPart"]) == 4
    assert document["distribution"][0]["encodingFormat"] == "application/vnd.ms-excel"
    assert validate_dataset(document).is_valid


def test_native_and_unreviewed_workbook_do_not_generate_partial_metadata(tmp_path):
    path = make_book(tmp_path / "irregular.xlsx", irregular=True)
    session = session_for(tmp_path, path, backend="native")
    with pytest.raises(UploadSessionError, match="Native"):
        _generate_and_reconcile(session)
    session.generation.generator = "auto"
    with pytest.raises(UploadSessionError):
        _generate_and_reconcile(session)


@pytest.mark.parametrize(
    "mode,size,compression",
    [
        ("sample", 100, None),
        ("complete", 1024 * 1024 + 1, None),
        ("complete", 100, "gzip"),
    ],
)
def test_excel_never_uses_text_sampling(mode, size, compression):
    with pytest.raises(ValueError, match="complete"):
        validate_capability(
            logical_format="xlsx",
            artifact_mode=mode,
            original_size=size,
            compression=compression,
            strategy="complete-file-v1",
        )


def test_http_inspection_uses_bounded_scratch_and_cleans_up(tmp_path):
    path = make_book(tmp_path / "source.xlsx", irregular=True)
    data = path.read_bytes()
    scratch = tmp_path / "scratch"
    manager = UploadSessionManager(scratch_root=scratch, require_tmpfs=False)
    manager.start()
    with TestClient(create_app(upload_session_manager=manager)) as client:
        headers = {
            "Content-Type": "application/octet-stream",
            "X-Original-SHA256": hashlib.sha256(data).hexdigest(),
        }
        response = client.post(
            "/api/v1/metadata/workbooks/inspect?filename=source.xlsx",
            content=data,
            headers=headers,
        )
        assert response.status_code == 200, response.text
        assert not response.json()["complete"]
        assert "no-store" in response.headers["cache-control"]
        assert not list(scratch.iterdir())
        choices = [
            {
                "sheet": "Interactions",
                "kind": "table",
                "header_row": 1,
                "generate_blank_headers": True,
            }
        ]
        response = client.post(
            "/api/v1/metadata/workbooks/inspect?filename=source.xlsx",
            content=data,
            headers={**headers, "X-Worksheet-Interpretations": json.dumps(choices)},
        )
        assert response.status_code == 200, response.text
        assert response.json()["complete"]
        assert len(response.json()["sheets"]) == 3
        assert not list(scratch.iterdir())
        response = client.post(
            "/api/v1/metadata/workbooks/inspect?filename=source.xlsx",
            content=b"bad workbook",
            headers={
                **headers,
                "X-Original-SHA256": hashlib.sha256(b"bad workbook").hexdigest(),
            },
        )
        assert response.status_code == 400
        assert not list(scratch.iterdir())


def test_http_generation_embeds_all_sheets_and_preserves_attribution(tmp_path):
    import time

    path = make_book(tmp_path / "source.xlsx", irregular=True, extra=True)
    data = path.read_bytes()
    sha = hashlib.sha256(data).hexdigest()
    scratch = tmp_path / "scratch"
    manager = UploadSessionManager(scratch_root=scratch, require_tmpfs=False)
    manager.start()
    choices = [
        {
            "sheet": "Interactions",
            "kind": "table",
            "header_row": 1,
            "generate_blank_headers": True,
        },
        {"sheet": "Notes", "kind": "non_tabular"},
    ]
    with TestClient(create_app(upload_session_manager=manager)) as client:
        created = client.post(
            "/api/v1/metadata/upload-sessions",
            json={
                "source_kind": "file",
                "source_name": path.name,
                "entries": [
                    {
                        "entry_id": "entry-1",
                        "relative_path": path.name,
                        "original_size": len(data),
                        "artifact_size": len(data),
                        "logical_format": "xlsx",
                        "artifact_mode": "complete",
                        "strategy": "complete-file-v1",
                        "worksheet_interpretations": choices,
                    }
                ],
                "generation": {
                    "generator": "auto",
                    "name": "Workbook",
                    "description": "Entire workbook",
                    "license": "License unspecified",
                    "url": "https://example.org",
                    "source_url": "https://example.org/parent",
                    "creators": [
                        {"name": "Source", "role": "upstream_creator"},
                        {"name": "Publisher", "role": "publisher"},
                    ],
                },
            },
        )
        assert created.status_code == 201, created.text
        session = created.json()
        base = f"/api/v1/metadata/upload-sessions/{session['session_id']}"
        headers = {"Authorization": f"Bearer {session['token']}"}
        uploaded = client.put(
            base + "/artifacts/entry-1",
            content=data,
            headers={**headers, "X-Original-SHA256": sha, "X-Artifact-SHA256": sha},
        )
        assert uploaded.status_code == 200
        assert client.post(base + "/finalize", headers=headers).status_code == 202
        for _ in range(500):
            status = client.get(base, headers=headers).json()
            if status["status"] in {"complete", "failed"}:
                break
            time.sleep(0.01)
        assert status["status"] == "complete", status
        result = status["result"]
        assert not result["validation"]["is_valid"]
        assert any(
            "requires a creator" in error for error in result["validation"]["errors"]
        )
        document = result["metadata"]
        assert len(document["recordSet"]) == 4
        assert len(document["hasPart"]) == 6
        assert len(document["distribution"]) == 1
        assert document["distribution"][0]["sha256"] == sha
        assert "creator" not in document
        assert document["publisher"][0]["name"] == "Publisher"
        assert document["prov:wasDerivedFrom"]["creator"][0]["name"] == "Source"
        assert not (scratch / session["session_id"]).exists()


def test_chart_sheet_is_documented_without_inventing_a_table(tmp_path):
    from openpyxl.chart import BarChart, Reference

    path = make_book(tmp_path / "charts.xlsx")
    book = openpyxl.load_workbook(path)
    sheet = book.create_chartsheet("Chart only")
    chart = BarChart()
    chart.add_data(Reference(book["Interactions"], min_col=1, min_row=1, max_row=2))
    sheet.add_chart(chart)
    book.save(path)
    book.close()
    report = inspect_workbook(path)
    assert report["complete"]
    assert report["sheets"][-1]["name"] == "Chart only"
    assert report["sheets"][-1]["status"] == "non_tabular"
    assert report["sheets"][-1]["columns"] == []


def test_expansion_limits_and_unknown_sheet_choices_are_rejected(tmp_path):
    import zipfile

    path = tmp_path / "oversized.xlsx"
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("large.xml", b"0" * (33 * 1024 * 1024))
    with pytest.raises(ValueError, match="expanded-size"):
        inspect_workbook(path)
    path = make_book(tmp_path / "valid.xlsx")
    with pytest.raises(ValueError, match="distinct sheets"):
        inspect_workbook(path, [{"sheet": "unknown", "kind": "non_tabular"}])


def test_workbook_without_tables_cannot_be_silently_skipped(tmp_path):
    path = tmp_path / "empty.xlsx"
    book = openpyxl.Workbook()
    book.save(path)
    book.close()
    session = session_for(tmp_path, path, text=True)
    with pytest.raises(UploadSessionError) as caught:
        _generate_and_reconcile(session)
    assert "at least one tabular sheet" in str(caught.value.__cause__)
