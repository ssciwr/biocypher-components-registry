"""Read Rhea's KEGG tagged records without converting or interpreting reactions."""

from __future__ import annotations

import re
from collections.abc import Iterable, Iterator
from dataclasses import dataclass

MAX_RECORD_BYTES = 1024 * 1024
LABEL = re.compile(r" {0,2}[A-Z][A-Z0-9_]* *\Z")
ENTRY = re.compile(r"RHEA:[0-9]+\Z")


@dataclass
class TaggedField:
    name: str
    lines: list[str]

    @property
    def value(self) -> str:
        return "\n".join(self.lines)


def read_rhea_records(lines: Iterable[str]) -> Iterator[list[TaggedField]]:
    """Yield complete ordered fields; preserve value whitespace and repetitions.

    Only the Rhea reaction profile is accepted. Counts and duplicate analysis
    deliberately belong to the browser, not to this source inspector.
    """
    fields: list[TaggedField] = []
    size = 0
    found = False
    for number, raw in enumerate(lines, 1):
        if number == 1:
            raw = raw.removeprefix("\ufeff")
        line = raw.removesuffix("\n").removesuffix("\r")
        if "\x00" in line:
            raise ValueError(f"Line {number}: binary data is not supported.")
        if not fields and not line.strip():
            continue
        size += len(raw.encode("utf-8"))
        if size > MAX_RECORD_BYTES:
            raise ValueError(f"Line {number}: a KEGG record exceeds 1 MiB.")
        if line == "///":
            if not fields:
                raise ValueError(f"Line {number}: empty KEGG record.")
            found = True
            yield fields
            fields = []
            size = 0
            continue
        label = line[:12]
        if label.strip():
            if len(line) < 12 or not LABEL.fullmatch(label):
                raise ValueError(f"Line {number}: invalid KEGG field label.")
            name, value = label.rstrip(), line[12:]
            if not fields:
                if name != "ENTRY" or not ENTRY.fullmatch(value):
                    raise ValueError(
                        f"Line {number}: expected a Rhea ENTRY identifier."
                    )
            elif name == "ENTRY":
                raise ValueError(f"Line {number}: missing /// before the next ENTRY.")
            fields.append(TaggedField(name, [value]))
        elif fields:
            fields[-1].lines.append(line[12:])
        else:
            raise ValueError(f"Line {number}: continuation without an ENTRY.")
    if fields:
        raise ValueError("Incomplete KEGG record: missing final /// terminator.")
    if not found:
        raise ValueError("Include at least one complete Rhea reaction record.")
