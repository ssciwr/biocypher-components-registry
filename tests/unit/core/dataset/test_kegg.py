"""KEGG grammar parity and original-file metadata, not sample statistics."""

import hashlib
import io
import json
from pathlib import Path

import pytest

from src.core.dataset.backends.auto_select import select_generator
from src.core.dataset.backends.native import NativeDatasetBuilder
from src.core.dataset.examples import records
from src.core.dataset.formats.kegg import KeggFormatHandler
from src.core.dataset.kegg import read_rhea_records
from src.core.dataset.request import GenerationRequest
from src.core.validation.dataset import validate_dataset

CASES = json.loads(Path("tests/fixtures/kegg/cases.json").read_text())


@pytest.mark.parametrize("case", CASES, ids=lambda case: case["name"])
def test_shared_rhea_grammar(case):
    if case["valid"]:
        assert list(read_rhea_records(io.StringIO(case["text"])))
    else:
        with pytest.raises(ValueError):
            list(read_rhea_records(io.StringIO(case["text"])))


def test_inspector_preserves_source_fields_and_whitespace(tmp_path):
    path = tmp_path / "rhea-reactions.txt"
    path.write_text(CASES[0]["text"])
    inspection = KeggFormatHandler().inspect(path)
    fields = {field.name: field for field in inspection.fields}
    assert fields["ENTRY"].examples == ["RHEA:00001"]
    assert fields["DEFINITION"].examples == ["α + water = product  "]
    assert fields["ENZYME"].examples == ["1.2.3.4\n2.3.4.5  "]
    assert fields["CUSTOM"].repeated
    assert inspection.is_tabular is False
    assert inspection.examples_count == 0  # No server-side dataset statistics.


def test_original_txt_native_metadata_has_no_invented_column_extraction(tmp_path):
    source = tmp_path / "rhea-reactions.txt"
    source.write_text(CASES[0]["text"])
    original = source.read_bytes()
    request = GenerationRequest(
        input_path=str(source),
        output_path=str(tmp_path / "metadata.jsonld"),
        name="Rhea reactions",
        description="Original tagged reaction records",
        url="https://www.rhea-db.org/",
        license_value="CC-BY-4.0",
        dataset_version="131",
        date_published="2024-03-24",
        citation="https://doi.org/10.1093/nar/gkab1016",
        creators=[{"name": "Swiss-Prot Group", "creator_type": "Organization"}],
    )
    assert select_generator(request)[0].name == "native"
    result = NativeDatasetBuilder().generate(request)
    document = result.document
    assert records(document["creator"])[0]["@type"] == "sc:Organization"
    distribution = document["distribution"][0]
    assert distribution["encodingFormat"] == "text/plain"
    assert distribution["sha256"] == hashlib.sha256(original).hexdigest()
    record_set = document["recordSet"][0]
    assert "data" not in record_set
    for field in record_set["field"]:
        assert field["source"]["fileObject"]["@id"] == distribution["@id"]
        assert "extract" not in field["source"]
    assert not any(
        key in json.dumps(document)
        for key in ["rowCount", "duplicateIdentifiers", "totalRecords"]
    )
    assert source.read_bytes() == original
    validation = validate_dataset(document)
    assert validation.is_valid, validation.errors


def test_tabular_txt_is_not_claimed_by_kegg(tmp_path):
    path = tmp_path / "table.txt"
    path.write_text("id\tvalue\n01\tunchanged\n")
    assert not KeggFormatHandler().supports(path)


def test_same_basename_sources_have_distinct_record_and_field_ids(tmp_path):
    for folder in [tmp_path, tmp_path / "nested"]:
        folder.mkdir(exist_ok=True)
        (folder / "rhea.txt").write_text(CASES[0]["text"])
    request = GenerationRequest(
        input_path=str(tmp_path),
        output_path=str(tmp_path / "metadata.jsonld"),
        validate=False,
    )
    document = NativeDatasetBuilder().generate(request).document
    sets = document["recordSet"]
    assert len({record_set["@id"] for record_set in sets}) == 2
    assert (
        len({field["@id"] for record_set in sets for field in record_set["field"]})
        == 10
    )
