from __future__ import annotations

import csv
import gzip
from copy import deepcopy

import pytest

from src.core.dataset.examples import (
    ExampleSource,
    add_field_examples,
    collect_examples,
)


def field(column, file_id="file", **extra):
    return {
        "@type": "cr:Field",
        "name": "Editable display name",
        "dataType": "sc:Text",
        "source": {"fileObject": {"@id": file_id}, "extract": {"column": column}},
        **extra,
    }


@pytest.mark.parametrize("delimiter", [",", "\t"])
@pytest.mark.parametrize("compressed", [False, True])
def test_observed_values_preserve_source_spelling(tmp_path, delimiter, compressed):
    path = tmp_path / "data"
    opener = gzip.open if compressed else open
    columns = ["id", "boolean", "empty", "text", "zero", "spaces", "date"]
    with opener(path, "wt", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle, delimiter=delimiter)
        writer.writerow(columns)
        writer.writerow(["", "", " \t ", "", "", "", ""])
        writer.writerow(
            ["0007", "false", "", "α,β\nsecond line", "0", "  value  ", "2026-12-15"]
        )
    fields = [field(column, examples=["stale"]) for column in columns]
    document = {"recordSet": {"field": fields}}
    warnings = add_field_examples(
        document, {"file": ExampleSource(path, delimiter, compressed)}
    )
    assert warnings == []
    assert [item.get("examples") for item in fields] == [
        ["0007"],
        ["false"],
        None,
        ["α,β\nsecond line"],
        ["0"],
        ["  value  "],
        ["2026-12-15"],
    ]
    assert all(item["name"] == "Editable display name" for item in fields)


def test_multiple_sources_and_record_sets_do_not_mix_columns(tmp_path):
    sources = {}
    record_sets = []
    for file_id, value in [("left", "one"), ("right", "two")]:
        path = tmp_path / file_id / "same.csv"
        path.parent.mkdir()
        path.write_text(f"id\n{value}\n")
        sources[file_id] = ExampleSource(path)
        record_sets.append({"field": field("id", file_id)})
    document = {"recordSet": record_sets}
    assert add_field_examples(document, sources) == []
    assert [rs["field"]["examples"] for rs in record_sets] == [["one"], ["two"]]


def test_ambiguous_missing_and_transformed_columns_are_not_guessed(tmp_path):
    path = tmp_path / "data.csv"
    path.write_text("duplicate,duplicate,good\na,b,c\n")
    transformed = field("good")
    transformed["source"]["transform"] = {"regex": "(.*)"}
    fields = [
        field("duplicate"),
        field("missing"),
        field("good", "unknown"),
        transformed,
        field("good"),
    ]
    before = deepcopy(fields)
    document = {"recordSet": [{"field": fields}]}
    warnings = add_field_examples(document, {"file": ExampleSource(path)})
    assert len(warnings) == 1 and "4 field(s)" in warnings[0]
    assert fields[:-1] == before[:-1]
    assert fields[-1]["examples"] == ["c"]


def test_read_failures_are_nonfatal_and_do_not_disclose_values(tmp_path):
    path = tmp_path / "secret.csv"
    path.write_text('id,empty\n"private value')
    document = {"recordSet": [{"field": [field("id"), field("empty")]}]}
    warnings = add_field_examples(document, {"file": ExampleSource(path)})
    assert warnings == ["Could not read column examples from 1 uploaded artifact(s)."]
    assert "examples" not in document["recordSet"][0]["field"][0]


def test_gzip_read_budget_is_enforced(tmp_path):
    path = tmp_path / "data.csv.gz"
    path.write_bytes(gzip.compress(b"id,empty\n" + b",\n" * 1000))
    document = {"recordSet": {"field": field("id")}}
    assert add_field_examples(
        document, {"file": ExampleSource(path, compressed=True, max_bytes=64)}
    )


def test_value_selection_is_shared_with_native_inspection():
    assert collect_examples([" ", "", "0001", "0001", "false", "0"], 3) == [
        "0001",
        "false",
        "0",
    ]
    assert collect_examples(["value"], 0) == []


def test_known_placeholder_does_not_hide_unrelated_unmapped_warning(tmp_path):
    path = tmp_path / "data.csv"
    path.write_text(",id\n0,1\n")
    placeholder = {
        "name": "Unnamed_column_1",
        "source": {"fileObject": {"@id": "file"}},
    }
    unrelated = field("missing")
    observed = field("id")
    document = {"recordSet": [{"field": [placeholder, unrelated, observed]}]}
    warnings = add_field_examples(
        document, {"file": ExampleSource(path)}, known_unmapped={id(placeholder)}
    )
    assert warnings == [
        "Column examples unavailable for 1 field(s) without an unambiguous source column."
    ]
    assert "examples" not in placeholder
    assert observed["examples"] == ["1"]
