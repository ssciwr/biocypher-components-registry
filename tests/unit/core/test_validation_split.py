from __future__ import annotations

from copy import deepcopy

import pytest

from src.core.adapter.document import build_adapter_document
from src.core.shared.constants import STANDARD_CONTEXT
from src.core.validation.adapter import (
    validate_adapter,
    validate_adapter_with_embedded_datasets,
)
from src.core.validation.dataset import validate_dataset


def _valid_dataset_document() -> dict:
    return {
        "@context": deepcopy(STANDARD_CONTEXT),
        "@type": "sc:Dataset",
        "name": "Example dataset",
        "description": "Example dataset",
        "conformsTo": "http://mlcommons.org/croissant/1.0",
        "citeAs": "https://example.org/dataset",
        "creator": {"@type": "sc:Person", "name": "Example Creator"},
        "datePublished": "2024-01-01T00:00:00",
        "license": "https://opensource.org/licenses/MIT",
        "url": "https://example.org/dataset",
        "version": "1.0.0",
        "distribution": [
            {
                "@id": "file-1",
                "@type": "cr:FileObject",
                "name": "data.csv",
                "contentUrl": "data.csv",
                "encodingFormat": "text/csv",
                "sha256": "abc123",
            }
        ],
        "recordSet": [
            {
                "@id": "rs-1",
                "@type": "cr:RecordSet",
                "name": "records",
                "field": [
                    {
                        "@id": "rs-1/id",
                        "@type": "cr:Field",
                        "name": "id",
                        "description": "Column 'id' from data.csv",
                        "dataType": "cr:Int64",
                        "source": {
                            "@id": "rs-1/id/source",
                            "fileObject": {"@id": "file-1"},
                            "extract": {"column": "id"},
                        },
                    }
                ],
            }
        ],
    }


def test_validate_dataset_accepts_dataset_root() -> None:
    document = _valid_dataset_document()

    result = validate_dataset(document)

    assert result.is_valid


@pytest.mark.parametrize("creator", [None, [], {}, [{}]])
def test_publisher_and_parent_creator_do_not_replace_required_dataset_creator(creator):
    document = _valid_dataset_document()
    document["creator"] = creator
    document["publisher"] = {"@type": "sc:Person", "name": "Known Publisher"}
    document["prov:wasDerivedFrom"] = {
        "@id": "https://example.org/parent",
        "creator": {"@type": "sc:Person", "name": "Parent Author"},
    }
    result = validate_dataset(document)
    assert not result.is_valid
    assert any("requires a creator" in error for error in result.errors)
    assert document["creator"] == creator


def test_creator_requirement_uses_parsed_jsonld_aliases():
    document = _valid_dataset_document()
    document["@context"]["datasetAuthor"] = "sc:creator"
    document["datasetAuthor"] = document.pop("creator")
    assert validate_dataset(document).is_valid


def test_adapter_creator_does_not_replace_embedded_dataset_creator():
    dataset = _valid_dataset_document()
    dataset["publisher"] = dataset.pop("creator")
    adapter = build_adapter_document(
        name="Example Adapter",
        description="Description",
        version="1.0.0",
        license_value="MIT",
        code_repository="https://github.com/example/adapter",
        creators=[{"@type": "sc:Person", "name": "Adapter Author"}],
        keywords=["adapter"],
        datasets=[dataset],
    )
    result = validate_adapter_with_embedded_datasets(adapter)
    assert not result.is_valid
    assert any("requires a creator" in error for error in result.errors)


def test_validate_adapter_rejects_dataset_root() -> None:
    document = _valid_dataset_document()

    result = validate_adapter(document)

    assert not result.is_valid


def test_validate_adapter_accepts_singleton_creator_and_has_part() -> None:
    dataset = _valid_dataset_document()
    dataset.pop("@context")
    document = {
        "@context": deepcopy(STANDARD_CONTEXT),
        "@type": "SoftwareSourceCode",
        "name": "BioCypher CollecTRI Adapter",
        "description": "Adapter integrating the CollecTRI resource into BioCypher.",
        "version": "0.0.1",
        "license": "https://github.com/biocypher/collectri/blob/main/LICENSE",
        "codeRepository": "https://github.com/biocypher/collectri",
        "creator": {"@type": "Person", "name": "Sebastian Lobentanzer"},
        "keywords": ["gene regulatory network"],
        "hasPart": dataset,
    }

    result = validate_adapter(document)

    assert result.is_valid
    assert result.errors == []
    assert isinstance(document["creator"], dict)
