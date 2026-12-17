"""Workbook inspection and Baker integration, shared by preview and generation."""

from __future__ import annotations

import datetime
import hashlib
import tempfile
import zipfile
from pathlib import Path
from typing import Any

from croissant_baker.handlers.spreadsheet_handler import SpreadsheetHandler
from croissant_baker.sources import make_source

from src.core.dataset.workbook_formats import WORKBOOK_MIMES

MAX_WORKBOOK_BYTES = 1024 * 1024
MAX_EXPANDED_BYTES = 32 * 1024 * 1024
MAX_SHEETS = 64
MAX_ROWS = 100_000
MAX_COLUMNS = 512
MAX_CELLS = 1_000_000


def cell_text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, (datetime.date, datetime.time, datetime.datetime)):
        return value.isoformat()
    return str(value)


class ChartSheetRows(list):
    """Marks a chart sheet without manufacturing a cell table."""


def _rows(path: Path) -> list[tuple[str, str, list[list[Any]]]]:
    """Use the same Excel libraries as Baker; never evaluate formulas or macros."""
    if path.stat().st_size > MAX_WORKBOOK_BYTES:
        raise ValueError(
            "Excel uploads are limited to complete workbooks of 1 MiB. Use the CLI for larger files."
        )
    total = 0
    result = []

    def collect(rows):
        nonlocal total
        values = []
        pending_blank_rows = 0
        for number, row in enumerate(rows, 1):
            row = list(row)
            while row and not cell_text(row[-1]).strip():
                row.pop()
            if not row:
                # Style-only cells can extend to Excel's final row. Keep row
                # coordinates, but never allocate trailing empty worksheet rows.
                pending_blank_rows += 1
                continue
            if number > MAX_ROWS or len(row) > MAX_COLUMNS:
                raise ValueError(
                    "Workbook exceeds the worksheet row or column inspection limit."
                )
            total += len(row)
            if total > MAX_CELLS:
                raise ValueError("Workbook exceeds the cell inspection limit.")
            values.extend([[] for _ in range(pending_blank_rows)])
            pending_blank_rows = 0
            values.append(row)
        while values and not any(cell_text(value).strip() for value in values[-1]):
            values.pop()
        return values

    if path.suffix.lower() == ".xls":
        import xlrd
        from croissant_baker.handlers.spreadsheet_handler import _xls_value

        book = xlrd.open_workbook(filename=str(path), on_demand=True)
        try:
            if book.nsheets > MAX_SHEETS:
                raise ValueError("Workbook exceeds the 64-sheet limit.")
            for sheet in book.sheets():
                rows = collect(
                    tuple(_xls_value(cell, book.datemode) for cell in sheet.row(index))
                    for index in range(sheet.nrows)
                )
                result.append(
                    (
                        sheet.name,
                        {0: "visible", 1: "hidden", 2: "veryHidden"}.get(
                            sheet.visibility, "visible"
                        ),
                        rows,
                    )
                )
        finally:
            book.release_resources()
    else:
        import openpyxl

        with zipfile.ZipFile(path) as archive:
            if sum(item.file_size for item in archive.infolist()) > MAX_EXPANDED_BYTES:
                raise ValueError("Workbook exceeds the 32 MiB expanded-size limit.")
        book = openpyxl.load_workbook(path, read_only=True, data_only=True)
        try:
            if len(book.sheetnames) > MAX_SHEETS:
                raise ValueError("Workbook exceeds the 64-sheet limit.")
            for name in book.sheetnames:
                sheet = book[name]
                if not hasattr(sheet, "iter_rows"):
                    result.append(
                        (
                            name,
                            getattr(sheet, "sheet_state", "visible"),
                            ChartSheetRows(),
                        )
                    )
                    continue
                sheet.reset_dimensions()
                result.append(
                    (
                        name,
                        sheet.sheet_state,
                        collect(sheet.iter_rows(values_only=True)),
                    )
                )
        finally:
            book.close()
    return result


def _headers(row: list, width: int) -> list[str]:
    names = []
    for index in range(width):
        raw = cell_text(row[index]) if index < len(row) else ""
        name = raw if raw.strip() else f"column_{index + 1}"
        # Avoid collisions involving generated labels without changing authored names.
        if not raw.strip():
            while name in names or name in [cell_text(value) for value in row]:
                name += "_generated"
        names.append(name)
    return names


def _preview(rows: list[list], width: int) -> list[list[str]]:
    """Show a prefix plus sparse-column witnesses, without an unbounded preview."""
    chosen = set(range(min(4, len(rows))))
    for column in range(width):
        witness = next(
            (
                index
                for index, row in enumerate(rows)
                if column < len(row) and cell_text(row[column]).strip()
            ),
            None,
        )
        if witness is not None and (len(chosen) < 16 or witness in chosen):
            chosen.add(witness)
    return [
        [
            cell_text(rows[index][column])[:240] if column < len(rows[index]) else ""
            for column in range(width)
        ]
        for index in sorted(chosen)
    ]


def inspect_workbook(path: Path, overrides: list[dict] | None = None) -> dict:
    """Account for every sheet; reuse Baker's table recognition and type inference."""
    rows_by_sheet = _rows(path)
    overrides = overrides or []
    names = [name for name, _, _ in rows_by_sheet]
    if len({item["sheet"] for item in overrides}) != len(overrides) or any(
        item["sheet"] not in names for item in overrides
    ):
        raise ValueError(
            "Worksheet interpretations must reference distinct sheets in this workbook."
        )
    choices = {item["sheet"]: item for item in overrides}
    handler = SpreadsheetHandler()
    try:
        metadata = handler.extract(make_source(path))
        automatic = {item["name"]: item for item in metadata["sheets"]}
        diagnostics = {
            item.part: item.detail
            for item in metadata.get("diagnostics", [])
            if item.part
        }
    except ValueError:
        automatic, diagnostics = {}, {}
    sheets = []
    for name, visibility, rows in rows_by_sheet:
        width = max((len(row) for row in rows), default=0)
        choice = choices.get(name)
        report = {
            "name": name,
            "visibility": visibility,
            "status": "needs_review",
            "problem": diagnostics.get(
                name,
                "Baker could not identify a single table. Confirm its header or mark this sheet as non-tabular.",
            ),
            "header_row": 1,
            "columns": [],
            "preview": _preview(rows, width),
            "observed_column_count": width,
            "record_count": 0,
            "header_confirmed": bool(choice),
        }
        if not width:
            report.update(
                status="non_tabular" if isinstance(rows, ChartSheetRows) else "empty",
                problem=None,
            )
        elif choice and choice.get("kind") == "non_tabular":
            report.update(status="non_tabular", problem=None)
        else:
            table = automatic.get(name)
            header_at = None
            if choice:
                candidate = choice.get("header_row", 1) - 1
                if not 0 <= candidate < min(len(rows), 100):
                    raise ValueError(
                        f"Sheet '{name}': header row must be within the first 100 rows."
                    )
                if any(
                    any(cell_text(value).strip() for value in row)
                    for row in rows[:candidate]
                ):
                    report["problem"] = (
                        "Rows before this header contain data. Use a separate, documented table export rather than omitting workbook content."
                    )
                else:
                    header_at = candidate
                    headers = _headers(rows[header_at], width)
                    if len(set(headers)) != len(headers):
                        report["problem"] = (
                            "Duplicate authored column names need a documented correction."
                        )
                        header_at = None
                    elif any(
                        index >= len(rows[header_at])
                        or not cell_text(rows[header_at][index]).strip()
                        for index in range(width)
                    ) and not choice.get("generate_blank_headers"):
                        report["problem"] = (
                            "Confirm generated names for the blank headers."
                        )
                        header_at = None
                    else:
                        # Give Baker an explicit interpretation, never alter the source workbook.
                        import openpyxl

                        with tempfile.TemporaryDirectory(dir=path.parent) as temp:
                            normalized = Path(temp) / "interpreted.xlsx"
                            book = openpyxl.Workbook()
                            sheet = book.active
                            sheet.append(headers)
                            for row in rows[header_at + 1 :]:
                                sheet.append(row)
                            book.save(normalized)
                            book.close()
                            try:
                                table = handler.extract(make_source(normalized))[
                                    "sheets"
                                ][0]
                            except ValueError:
                                table = None
                                header_at = None
                                report["problem"] = (
                                    "Baker still cannot identify a single table with this header. Review the sheet layout."
                                )
            elif table and width == len(table["columns"]):
                for index, row in enumerate(rows[:100]):
                    if [value.strip() for value in _headers(row, width)] == table[
                        "columns"
                    ]:
                        header_at = index
                        break
            if header_at is not None and table:
                headers = _headers(rows[header_at], width)
                original_headers = [
                    cell_text(rows[header_at][index])
                    if index < len(rows[header_at])
                    else ""
                    for index in range(width)
                ]
                if any(not value.strip() for value in original_headers) and not choice:
                    report["problem"] = (
                        "This sheet has blank headers. Confirm generated column names."
                    )
                else:
                    examples = []
                    for column in range(width):
                        examples.append(
                            next(
                                (
                                    cell_text(row[column])
                                    for row in rows[header_at + 1 :]
                                    if column < len(row)
                                    and cell_text(row[column]).strip()
                                ),
                                None,
                            )
                        )
                    report.update(
                        status="table",
                        problem=None,
                        header_row=header_at + 1,
                        record_count=table["num_rows"],
                        row_count_is_exact=table["row_count_is_exact"],
                        columns=[
                            {
                                "name": label,
                                "original_header": original_headers[index],
                                "position": index + 1,
                                "generated": not original_headers[index].strip(),
                                "data_type": table["column_types"][index],
                                "example": examples[index],
                            }
                            for index, label in enumerate(headers)
                        ],
                        preview=_preview(rows[header_at + 1 :], width),
                    )
        sheets.append(report)
    return {
        "filename": path.name,
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "sheets": sheets,
        "complete": all(sheet["status"] != "needs_review" for sheet in sheets),
    }


class ReviewedSpreadsheetHandler(SpreadsheetHandler):
    """Use Baker generation with the complete, reviewed workbook interpretation."""

    def __init__(self, reports: dict[str, dict]):
        self.reports = reports

    def extract(self, source, **kwargs):
        report = self.reports[source.relative_path.as_posix()]
        if not report["complete"]:
            raise ValueError("All workbook sheets must be resolved before generation.")
        tables = [sheet for sheet in report["sheets"] if sheet["status"] == "table"]
        if not tables:
            raise ValueError("The workbook contains no tabular sheets.")
        return {
            "file_name": source.name,
            "file_size": source.size,
            "sha256": source.sha256,
            "encoding_format": WORKBOOK_MIMES[source.suffix.lstrip(".")],
            "diagnostics": [],
            "sheets": [
                {
                    "name": sheet["name"],
                    "visibility": sheet["visibility"],
                    "columns": [col["name"] for col in sheet["columns"]],
                    "column_types": [col["data_type"] for col in sheet["columns"]],
                    "num_rows": sheet["record_count"],
                    "row_count_is_exact": sheet["row_count_is_exact"],
                }
                for sheet in tables
            ],
        }
