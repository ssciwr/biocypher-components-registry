"""Observed column examples, independent of metadata generation backends."""

from __future__ import annotations

import csv
import gzip
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any


@dataclass(frozen=True, slots=True)
class ExampleSource:
    """A trusted local artifact associated with a generated FileObject ID."""

    path: Path
    delimiter: str = ","
    compressed: bool = False
    max_bytes: int = 1024 * 1024
    format: str = "delimited"


def collect_examples(values: Iterable[str], count: int = 1) -> list[str]:
    """Select distinct nonblank values without changing their source spelling."""
    result: list[str] = []
    if count <= 0:
        return result
    for value in values:
        if value.strip() and value not in result:
            result.append(value)
            if len(result) >= count:
                break
    return result


def records(value: Any) -> list[dict[str, Any]]:
    """Normalize Croissant's singular-or-list node representation."""
    if isinstance(value, dict):
        return [value]
    if isinstance(value, list):
        return [item for item in value if isinstance(item, dict)]
    return []


def dataset_fields(document: dict[str, Any]) -> Iterator[dict[str, Any]]:
    """Visit actual dataset fields rather than arbitrary example-bearing nodes."""
    for record_set in records(document.get("recordSet")):
        yield from records(record_set.get("field"))


def add_field_examples(
    document: dict[str, Any],
    sources: dict[str, ExampleSource],
    *,
    known_unmapped: set[int] | None = None,
) -> list[str]:
    """Attach one source value per directly mapped column, in place.

    Paths come from the upload inventory, never from generated URLs. Warnings
    contain counts only: cell values and scratch paths must not enter logs.
    """
    pending: dict[str, dict[str, list[dict[str, Any]]]] = {}
    unmapped = 0
    for field in dataset_fields(document):
        field.pop("examples", None)
        mapping = field.get("source")
        if not isinstance(mapping, dict):
            unmapped += 1
            continue
        file_object = mapping.get("fileObject")
        file_id = (
            file_object.get("@id") if isinstance(file_object, dict) else file_object
        )
        extract = mapping.get("extract")
        column = extract.get("column") if isinstance(extract, dict) else None
        if (
            isinstance(file_id, str)
            and file_id in sources
            and sources[file_id].format == "kegg"
            and not extract
        ):
            column = field.get("name")
        if (
            not isinstance(file_id, str)
            or file_id not in sources
            or not isinstance(column, str)
            or mapping.get("transform")
        ):
            if known_unmapped is None or id(field) not in known_unmapped:
                unmapped += 1
            continue
        pending.setdefault(file_id, {}).setdefault(column, []).append(field)

    failed = 0
    for file_id, columns in pending.items():
        try:
            values, missing = _read_examples(sources[file_id], set(columns))
        except (OSError, UnicodeError, csv.Error, ValueError):
            failed += 1
            continue
        unmapped += sum(len(columns[column]) for column in missing)
        for column, value in values.items():
            for field in columns[column]:
                field["examples"] = [value]

    warnings = []
    if unmapped:
        warnings.append(
            f"Column examples unavailable for {unmapped} field(s) without an unambiguous source column."
        )
    if failed:
        warnings.append(
            f"Could not read column examples from {failed} uploaded artifact(s)."
        )
    return warnings


def _read_examples(
    source: ExampleSource, columns: set[str]
) -> tuple[dict[str, str], set[str]]:
    if source.format == "kegg":
        from src.core.dataset.kegg import read_rhea_records

        if source.path.stat().st_size > source.max_bytes:
            raise ValueError("KEGG example source exceeds its byte budget.")
        values: dict[str, str] = {}
        seen: set[str] = set()
        with source.path.open(encoding="utf-8-sig", newline="") as handle:
            for record in read_rhea_records(handle):
                for field in record:
                    seen.add(field.name)
                    example = collect_examples([field.value])
                    if field.name in columns and field.name not in values and example:
                        values[field.name] = example[0]
        return values, columns - seen
    opener = gzip.open if source.compressed else open
    with opener(source.path, "rt", encoding="utf-8-sig", newline="") as handle:
        reader = csv.reader(
            _bounded_lines(handle, source.max_bytes),
            delimiter=source.delimiter,
            strict=True,
        )
        header = next(reader, [])
        missing = {column for column in columns if header.count(column) != 1}
        indexes = {header.index(column): column for column in columns - missing}
        values: dict[str, str] = {}
        if not indexes:
            return values, missing
        for row in reader:
            for index, column in list(indexes.items()):
                if index < len(row):
                    example = collect_examples([row[index]])
                    if example:
                        values[column] = example[0]
                        del indexes[index]
            if not indexes:
                break
        return values, missing


def _bounded_lines(handle: Any, remaining: int) -> Iterator[str]:
    """Bound decompression as well as compressed artifact bytes."""
    while line := handle.readline(remaining + 1):
        remaining -= len(line.encode("utf-8"))
        if remaining < 0:
            raise ValueError("Example input exceeds its byte budget.")
        yield line
