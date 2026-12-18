"""Native metadata inspection for the Rhea KEGG text profile."""

from pathlib import Path

from src.core.dataset.examples import collect_examples
from src.core.dataset.formats.base import TEXT_TYPE, FormatHandler
from src.core.dataset.kegg import read_rhea_records
from src.core.dataset.request import FileInspection, InferredField


class KeggFormatHandler(FormatHandler):
    croissant_baker_supported = False

    def supports(self, path: Path) -> bool:
        if path.suffix.lower() != ".txt":
            return False
        try:
            with path.open(encoding="utf-8-sig") as handle:
                prefix = handle.read(4096)
            first = next((line for line in prefix.splitlines() if line.strip()), "")
            return first[:12] == "ENTRY       " and first[12:].startswith("RHEA:")
        except (OSError, UnicodeError):
            return False

    def inspect(self, path: Path) -> FileInspection:
        examples: dict[str, list[str]] = {}
        repeated: set[str] = set()
        with path.open(encoding="utf-8-sig", newline="") as handle:
            for record in read_rhea_records(handle):
                seen: set[str] = set()
                for field in record:
                    if field.name in seen:
                        repeated.add(field.name)
                    seen.add(field.name)
                    examples[field.name] = collect_examples(
                        [*examples.get(field.name, []), field.value]
                    )
        return FileInspection(
            path=path,
            encoding_format="text/plain",
            is_tabular=False,
            fields=[
                InferredField(
                    name=name,
                    data_type=TEXT_TYPE,
                    examples=values,
                    description=f"Original KEGG field '{name}'; continuation lines and whitespace are preserved.",
                    repeated=name in repeated,
                )
                for name, values in examples.items()
            ],
        )
