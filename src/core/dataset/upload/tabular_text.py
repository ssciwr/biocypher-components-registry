"""Validate tabular artifacts and stage aliases when generator formats differ."""

from __future__ import annotations

import csv
import gzip
import tempfile
from pathlib import Path

from src.core.dataset.upload.errors import UploadSessionError
from src.core.dataset.upload.limits import MAX_ARTIFACT_BYTES
from src.core.dataset.upload.models import UploadSession


def validate_text_table(
    path: Path,
    logical_format: str,
    source_name: str,
    *,
    allow_single_column: bool = False,
    allow_unnamed: bool = False,
) -> None:
    """Validate the bounded artifact, without claiming to scan its full source."""
    if path.stat().st_size > MAX_ARTIFACT_BYTES:
        raise UploadSessionError(
            f"'{source_name}': text artifact exceeds the upload limit."
        )
    try:
        with path.open(encoding="utf-8-sig", newline="") as handle:
            reader = csv.reader(
                handle, delimiter="\t" if logical_format == "tsv" else ",", strict=True
            )
            header = next(reader, [])
            named_headers = [cell for cell in header if cell.strip()]
            if (
                len(header) < (1 if allow_single_column else 2)
                or (not allow_unnamed and len(named_headers) != len(header))
                or len(set(named_headers)) != len(named_headers)
            ):
                raise ValueError(
                    "Use distinct, nonblank column headers."
                    if allow_single_column
                    else "Use at least two distinct, nonblank column headers."
                )
            records = 0
            for row in reader:
                if not row or row == [""]:
                    continue
                if len(row) != len(header):
                    raise ValueError(
                        "Rows have different numbers of columns. Check the separator or file."
                    )
                if any("\x00" in cell for cell in row):
                    raise ValueError("The file contains binary data.")
                records += 1
            if any("\x00" in cell for cell in header):
                raise ValueError("The file contains binary data.")
            if not records:
                raise ValueError("Include a header and at least one data record.")
    except (UnicodeError, csv.Error, ValueError) as exc:
        raise UploadSessionError(
            f"'{source_name}': invalid UTF-8 CSV/TSV table. {exc}"
        ) from exc


def prepare_text_artifacts(session: UploadSession) -> None:
    """Stage uploaded artifacts under scratch aliases when a generator needs one."""
    for entry in session.entries.values():
        name = entry.relative_path.lower()
        is_txt = name.endswith(".txt")
        mismatched = (
            entry.compression is None
            and name.endswith((".csv", ".tsv"))
            and not name.endswith(f".{entry.logical_format}")
        )
        if not is_txt and not mismatched:
            continue
        if entry.compression is not None:
            raise UploadSessionError("Compressed TXT uploads are not supported.")
        source = session.input_root / entry.generation_path
        if entry.logical_format == "kegg":
            from src.core.dataset.kegg import read_rhea_records

            if source.stat().st_size > MAX_ARTIFACT_BYTES:
                raise UploadSessionError("KEGG artifact exceeds the upload limit.")
            try:
                with source.open(encoding="utf-8-sig", newline="") as handle:
                    for _record in read_rhea_records(handle):
                        pass
            except (UnicodeError, ValueError) as exc:
                raise UploadSessionError(f"Invalid KEGG source: {exc}") from exc
            # Keep tagged text intact; only tabular TXT needs generator aliases.
            continue
        validate_text_table(
            source,
            entry.logical_format,
            entry.relative_path,
            allow_single_column=not is_txt,
            allow_unnamed=True,
        )
        if entry.artifact_relative_path is not None:
            continue
        directory = Path(tempfile.mkdtemp(prefix="txt-upload-", dir=session.input_root))
        # A unique basename also avoids generator record-set ID collisions.
        staged = directory / f"{directory.name}.{entry.logical_format}"
        source.replace(staged)
        entry.artifact_relative_path = staged.relative_to(session.input_root).as_posix()


def has_unnamed_columns(session: UploadSession) -> bool:
    """Detect blank headers in bounded upload artifacts, without changing bytes."""
    found = False
    for entry in session.entries.values():
        if entry.logical_format == "kegg":
            continue
        path = session.input_root / entry.generation_path
        opener = gzip.open if entry.compression == "gzip" else open
        try:
            with opener(path, "rt", encoding="utf-8-sig", newline="") as handle:
                header = next(
                    csv.reader(
                        handle,
                        delimiter="\t" if entry.logical_format == "tsv" else ",",
                        strict=True,
                    ),
                    [],
                )
            if any(not cell.strip() for cell in header):
                named = [cell for cell in header if cell.strip()]
                if len(set(named)) != len(named):
                    raise UploadSessionError(
                        f"'{entry.relative_path}': named column headers must be distinct."
                    )
                found = True
        except (OSError, EOFError, UnicodeError, csv.Error) as exc:
            raise UploadSessionError(
                f"'{entry.relative_path}': could not read the table header."
            ) from exc
    return found
