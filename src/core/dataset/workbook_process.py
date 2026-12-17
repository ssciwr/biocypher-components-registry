"""Bounded workbook worker: Baker-backed inspection and generation."""

from __future__ import annotations

import argparse
import json
import os
import secrets
import sys
from pathlib import Path

from src.core.dataset.process import run_bounded_process
from src.core.dataset.upload.limits import MAX_GENERATED_JSON_BYTES


def run_workbook_operation(payload: dict, scratch: Path) -> dict:
    request = scratch / f".workbook-request-{secrets.token_hex(8)}.json"
    output = scratch / f".workbook-result-{secrets.token_hex(8)}.json"
    request.write_text(
        json.dumps({**payload, "result_path": str(output)}), encoding="utf-8"
    )
    os.chmod(request, 0o600)
    try:
        result = run_bounded_process(
            [
                sys.executable,
                "-m",
                "src.core.dataset.workbook_process",
                "--request",
                str(request),
            ],
            scratch_directory=scratch,
        )
        if result.timed_out or result.returncode or not output.is_file():
            raise ValueError(
                "Workbook processing failed or exceeded its limits. Supply an unencrypted Excel workbook within the upload limits."
            )
        if output.stat().st_size > MAX_GENERATED_JSON_BYTES:
            raise ValueError("Workbook metadata exceeds the response limit.")
        report = json.loads(output.read_text())
        if "error" in report:
            raise ValueError(report["error"])
        return report
    finally:
        request.unlink(missing_ok=True)
        output.unlink(missing_ok=True)


def generate(payload: dict) -> dict:
    from croissant_baker.handlers.registry import HandlerRegistry, builtin_handlers
    from croissant_baker.handlers.spreadsheet_handler import SpreadsheetHandler
    from croissant_baker.metadata_generator import MetadataGenerator

    from src.core.dataset.document import build_creator
    from src.core.dataset.workbooks import ReviewedSpreadsheetHandler, inspect_workbook

    reports = {}
    input_root = Path(payload["input_root"])
    for entry in payload["entries"]:
        reports[entry["path"]] = inspect_workbook(
            input_root / entry["path"], entry.get("interpretations")
        )
    unresolved = [
        sheet["name"]
        for report in reports.values()
        for sheet in report["sheets"]
        if sheet["status"] == "needs_review"
    ]
    if unresolved:
        raise ValueError(
            "Review unresolved workbook sheets before generation: "
            + ", ".join(unresolved)
        )
    if any(
        not any(sheet["status"] == "table" for sheet in report["sheets"])
        for report in reports.values()
    ):
        raise ValueError(
            "Each uploaded workbook must contain at least one tabular sheet."
        )
    handlers = [
        handler
        for handler in builtin_handlers()
        if not isinstance(handler, SpreadsheetHandler)
    ]
    handlers.insert(0, ReviewedSpreadsheetHandler(reports))
    options = payload["generation"]
    creators = [
        build_creator(
            name=item["name"],
            creator_type=item.get("creator_type", "Person"),
            **{
                key: item.get(key, "")
                for key in ("url", "email", "affiliation", "identifier")
            },
        )
        for item in options["creators"]
    ]
    generator = MetadataGenerator(
        dataset_path=str(input_root),
        name=options["name"],
        description=options.get("description"),
        url=options.get("url"),
        license=options.get("license_value"),
        citation=options.get("citation"),
        version=options.get("dataset_version"),
        date_published=options.get("date_published"),
        creators=creators,
        handlers=HandlerRegistry(handlers),
        max_workers=1,
    )
    document = generator.generate_metadata()
    generated_workbooks = {
        item.get("contentUrl")
        for item in document.get("distribution", [])
        if item.get("contentUrl") in reports
    }
    if generated_workbooks != set(reports):
        raise ValueError("Baker did not describe every uploaded workbook.")
    field_examples = {}
    manifest = []
    for file_object in document.get("distribution", []):
        report = reports.get(file_object.get("contentUrl"))
        if report is None:
            continue
        file_id = file_object["@id"]
        by_sheet = {sheet["name"]: sheet for sheet in report["sheets"]}
        bound = set()
        for record_set in document.get("recordSet", []):
            fields = record_set.get("field", [])
            if (
                not fields
                or fields[0].get("source", {}).get("fileObject", {}).get("@id")
                != file_id
            ):
                continue
            sheet = by_sheet.get(record_set["name"])
            if (
                sheet is None
                or sheet["status"] != "table"
                or len(fields) != len(sheet["columns"])
            ):
                raise ValueError(
                    "Workbook sheet bindings do not match generated fields."
                )
            bound.add(sheet["name"])
            field_examples.update(
                {
                    field["@id"]: column["example"]
                    for field, column in zip(fields, sheet["columns"])
                    if column["example"] is not None
                }
            )
        if bound != {
            sheet["name"] for sheet in report["sheets"] if sheet["status"] == "table"
        }:
            raise ValueError("Baker did not describe every workbook table.")
        for index, sheet in enumerate(report["sheets"]):
            generated = [
                f"column {column['position']} → {column['name']}"
                for column in sheet["columns"]
                if column["generated"]
            ]
            description = f"Worksheet; {sheet['visibility']}; {sheet['status']}."
            if sheet["status"] == "table":
                description += f" Header row {sheet['header_row']}."
            if generated:
                description += (
                    " Generated names for blank headers: " + "; ".join(generated) + "."
                )
            if sheet["header_confirmed"]:
                description += " Interpretation confirmed by the user."
            manifest.append(
                {
                    "@type": "sc:CreativeWork",
                    "@id": f"{file_id}/worksheet_{index}",
                    "name": sheet["name"],
                    "position": index + 1,
                    "isPartOf": {"@id": file_id},
                    "description": description,
                }
            )
    document["hasPart"] = manifest
    return {
        "document": document,
        "field_examples": field_examples,
        "workbooks": reports,
    }


def main():
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--request", required=True)
    args = parser.parse_args()
    path = Path(args.request).resolve()
    scratch = Path.cwd().resolve()
    if (
        path.parent != scratch
        or not path.name.startswith(".workbook-request-")
        or path.stat().st_size > MAX_GENERATED_JSON_BYTES
    ):
        raise SystemExit("Invalid workbook request.")
    payload = json.loads(path.read_text())
    path.unlink()
    output = Path(payload["result_path"]).resolve()
    if output.parent != scratch or not output.name.startswith(".workbook-result-"):
        raise SystemExit("Invalid workbook result path.")
    try:
        if payload["operation"] == "inspect":
            from src.core.dataset.workbooks import inspect_workbook

            result = inspect_workbook(
                Path(payload["path"]), payload.get("interpretations")
            )
        else:
            result = generate(payload)
    except ValueError as exc:
        result = {"error": str(exc)}
    except Exception:  # noqa: BLE001 -- child boundary; never expose parser diagnostics or cell values.
        result = {
            "error": "Could not read the workbook. Supply an unencrypted Excel file with readable worksheets."
        }
    encoded = json.dumps(result, ensure_ascii=False)
    if len(encoded.encode()) > MAX_GENERATED_JSON_BYTES:
        encoded = json.dumps({"error": "Workbook metadata exceeds the response limit."})
    output.write_text(encoded, encoding="utf-8")


if __name__ == "__main__":
    main()
