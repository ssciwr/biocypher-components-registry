# KEGG flat-file upload: evidence and proposed scope

Reviewed: 2026-12-18. Status: initial Rhea reaction TXT support implemented in the registry's native path.
The investigation below records the design evidence and historical baseline;
the implementation section describes the delivered scope.

## Implemented Rhea inspection

Select the original uncompressed Rhea reaction `.txt` in the source dataset
picker. Detection starts a Web Worker that reads through EOF, hashes the original
bytes and calculates full-file record, identifier, duplicate and field-coverage
statistics. The UI shows progress, cancellation, read-only totals and bounded
line/identifier diagnostics. No source records are rendered as an editable table.
Existing table formats retain their own separator and preview interface.

In dataset details, Rhea uses a **KEGG record structure** view instead of the
column editor. Record identifiers, field names, types and source references are
read-only. Users can edit field descriptions; observed artifact examples and the
existing full-file browser statistics are collapsed by default. Per-field
nonblank coverage comes from the original full-file inspection, matched by source
reference and SHA-256. After restoring a draft without its local file inspection,
the structure remains read-only and statistics are explicitly unavailable. No
counts are reconstructed from the server artifact or examples.

Actual dataset-details view after editing a field description (two-record test
fixture; ENZYME is present in one record):

![KEGG record structure review](images/rhea-record-structure.png)

Actual browser screenshot using a three-record test fixture (the duplicate is
intentional):

![Rhea inspection summary](images/rhea-inspection-summary.png)

Duplicate identifiers count distinct IDs that recur. Extra occurrences count
records beyond each ID's first occurrence. Identical repeats compare ordered
parsed fields and all value lines, preserving whitespace; line-ending conventions
are not content. Conflicting groups are IDs with multiple parsed signatures.
These metrics overlap and must not be added as disjoint categories. Whole-file
SHA-256 remains the byte identity. Statistics count complete terminated records;
truncated records produce structural errors and block generation.

Sampling retains whole original records, including witnesses for field presence,
nonblank values and repeated labels. Browser sampling targets 768 KiB and never
cuts a record. Sources up to 1 MiB use the original complete file. Existing server
budgets apply. Diagnostic display is capped at 50 findings; browser inspection
is bounded to 250,000 distinct record fingerprints and 4,096 field labels.
Exceeding a resource bound marks the inspection incomplete instead of reporting
approximate totals. Changing or cancelling a source terminates its worker.

Only the bounded source artifact reaches the server. Full-file statistics stay
in the browser and are not submitted as server-verified metadata. The server
validates Rhea structure and uses the existing native generator, Organization
attribution and shared example extraction. The output describes the original
`text/plain` distribution with its original size, URL and SHA-256, field source
links and small examples. It contains no `recordSet.data`, sample-derived totals
or CSV extraction instructions. Source links express provenance, not executable
KEGG extraction; generic `mlcroissant` data loading is not promised.

Automatic routing selects Native for this format. Explicit Baker selection is
rejected for KEGG uploads. Mixed selections that cannot all be handled natively
are rejected rather than letting Baker omit the KEGG file. The native CLI can
inspect the full original TXT using `dataset direct --generator native`.
Gzip TXT, other KEGG profiles and biological reaction interpretation remain
outside this first implementation. No dataset, software dependency or source
file is converted or edited by inspection.

## Finding

Rhea explicitly identifies its TXT distribution as **KEGG text format**, with
`rhea-reactions.txt.gz` using **KEGG REACTION format** and
`rhea-compounds.txt.gz` using **KEGG COMPOUND format**. The earlier description
as merely resembling KEGG was too tentative.

The decisive source is the [official Rhea TXT README](https://ftp.expasy.org/databases/rhea/txt/README.txt).
It also explains that Rhea retains TXT for backwards compatibility and recommends
other distribution formats. The fetched README is 806 bytes, SHA-256
`3f743c62a3a8f9dc05420b80cfc14e8d367191e1c61278fc46b615ebd29b7ff5`.
These match the README member recorded from the official release-131 archive
during the dataset investigation. This is evidence for the consumed release,
not an inference based solely on today's website.

**Recommendation:** a feature named **KEGG flat-file import** has reuse value
beyond this one Rhea file. Implement a shared record reader with explicit tested
profiles, beginning with Rhea reactions and KEGG REACTION. Broader KEGG record
types can reuse lexical inspection, but require their own semantic coverage.
Do not advertise support for every biological tagged flat file.

Backend decision following the direct Baker checks below: implement this as a
registry **native backend** capability. Baker does not need to be extended or
upgraded for this feature. Use the existing native-only format selection path.

## Evidence of use and boundaries

| Resource or tool | Verified finding | Implication |
|---|---|---|
| [KEGG entry documentation](https://www.kegg.jp/kegg/docs/dbentry.html) | Documents fields for reactions, compounds, genes, enzymes, pathways, modules, drugs, diseases and other entry types. | This is an established ecosystem format with different record schemas. |
| [KEGG API manual](https://www.kegg.jp/kegg/rest/keggapi.html) | `get` returns flat-file entries; the manual says these are available for KEGG databases except BRITE. Other API operations return other text layouts. | Support has uses across KEGG. Do not equate every KEGG text response with this format. |
| [Rhea TXT README](https://ftp.expasy.org/databases/rhea/txt/README.txt) | Explicitly adopts KEGG REACTION and COMPOUND formats. | A verified independent database reuses the layout. Rhea's legacy warning does not mean KEGG has retired it. |
| [Biopython KEGG API](https://biopython.org/docs/latest/api/Bio.KEGG.html) and [tutorial](https://biopython.org/docs/latest/Tutorial/chapter_kegg.html) | Provides KEGG modules; tutorial warns that parser coverage is incomplete. | Existing Python support is evidence of ecosystem use, not proof of complete lossless coverage. |
| [Bioconductor KEGGREST vignette](https://bioconductor.org/packages/release/bioc/vignettes/KEGGREST/inst/doc/KEGGREST-vignette.html) | `keggGet()` downloads and parses KEGG flat files into R objects. | Established support also exists in R. |
| [UniProt manual](https://web.expasy.org/docs/userman.html) | Two-character line codes, beginning with `ID` and ending with `//`. | Related record-oriented design, but a separate grammar and parser. |
| [ExPASy ENZYME manual](https://ftp.expasy.org/databases/enzyme/enzuser.txt) | Codes occupy columns 1–2, values begin at column 6; `//` ends an entry. | ExPASy ENZYME is not KEGG ENZYME format despite the shared subject matter. |
| [GenBank sample record](https://www.ncbi.nlm.nih.gov/genbank/samplerecord/) | `LOCUS`, feature tables, sequence sections and `//` termination. | Another distinct format; apparent tag similarity does not establish compatibility. |

This evidence establishes practical reuse in bioinformatics. No numerical
adoption rate, universal interchange standard, or compatibility across all these
formats has been established. KEGG flat files are distinct from KGML XML, KCF
chemical structure files, FASTA exports and standalone BRITE hierarchy text.
A `BRITE` field inside an ordinary KEGG record is still part of that record.

## Observed grammar

The shared outer layout uses a 12-character label area, values beginning at
column 13, an `ENTRY` field starting each record, and a standalone `///` line
ending it. A blank label area continues the preceding field. Multiple records
can occur in one file, with blank lines between them.

It is a fixed-width **label** layout, not a fixed-width rectangular table.
The values have variable lengths. Real files require:

- Optional fields and fields first encountered late in the file.
- Continuation lines whose indentation inside the value can be meaningful.
- Repeated field occurrences, with order retained.
- Indented labels such as `  AUTHORS`, which differ from blank-label continuation lines.
- Repeated reference blocks whose authors, titles and journals must remain associated.
- Long values, sequence sections and nested classifications.
- Preservation of unknown fields rather than a hard-coded four-field projection.

`ENTRY` values are profile-specific: Rhea uses `RHEA:10000`; KEGG reactions
include identifiers such as `R00200` plus an entry-type label; KEGG enzymes
begin with `EC`, followed by the EC number. A reader must not impose KEGG ID
syntax on Rhea or take the first whitespace token as the ID for every profile.

## File inspection experiment

Read the complete active Rhea reaction file and fetched small, explicit KEGG
examples on 2026-12-18. A temporary lexical probe preserved field occurrences,
the 12-character label, value-line boundaries, indentation and record order.
Fetched parser source was inspected as text/AST, not imported or executed.
Original datasets were not modified; KEGG examples remain in `/tmp`.

| Input | Records | Continuation lines | Notable finding |
|---|---:|---:|---|
| MetaLinks Rhea release 131 | 65,080 | 7 | Four labels; all seven continuations belong to `ENZYME`. Full counts match the independently prepared inventory. |
| [KEGG R00200 and R00010](https://rest.kegg.jp/get/R00200+R00010) | 2 | 23 | Multirecord response, blank inter-record line, indented hierarchy values. |
| [KEGG C00031](https://rest.kegg.jp/get/C00031) | 1 | 150 | Long lists and chemical structure sections. |
| [KEGG EC 1.1.1.1](https://rest.kegg.jp/get/ec:1.1.1.1) | 1 | 8,905 | Five `REFERENCE` blocks, each with indented author/title/journal labels; record is 481,077 bytes. |
| [KEGG hsa:7157](https://rest.kegg.jp/get/hsa:7157) | 1 | 329 | Indented `ELEMENT` label and amino-acid/nucleotide sequence sections. |
| [KEGG M00001](https://rest.kegg.jp/get/M00001) | 1 | 7,252 | Large `COMPLETE` field; record is 330,880 bytes. |

All six fetched KEGG records and all 65,080 Rhea records were lexically
recognized without orphan continuations or unterminated records. This is a
feasibility check, not a claim of full semantic compatibility or production
validation across KEGG releases.

Rhea's longest observed physical line is 688 bytes. Do not impose an 80-character
line limit based on older writer conventions. Large KEGG entries also show why
arbitrary line counts or byte prefixes are unsuitable record boundaries.

Snapshot SHA-256 values for repeatable comparison:

| Fetched example | SHA-256 |
|---|---|
| R00200 + R00010 | `6ebbf7035edd3f4254f8acd7c943811832e4c3c66ac5428e5ddefefaf6df0432` |
| C00031 | `095395c7adebf0e6a894b092a1a17ab494e5cc5e8caac0a3536a41f6b2cc7674` |
| EC 1.1.1.1 | `8d90b37d21d73815328e1141fafc1290a086040175852432489dba63b98f65b6` |
| hsa:7157 | `c426b2a867f5907ea9deee432e5d55c7ca10ff84830999d3fae5e9e5ef805d85` |
| M00001 | `04aced1f3609d50ee5097e85cbbedad106919225a18c00cb56ed65985b867781` |

These live API URLs are examples, not immutable releases. Hashes identify the
observed snapshots; do not assume future responses have identical bytes.

## Parser reuse

The [Biopython Compound parser](https://github.com/biopython/biopython/blob/master/Bio/KEGG/Compound/__init__.py)
and [Enzyme parser](https://github.com/biopython/biopython/blob/master/Bio/KEGG/Enzyme/__init__.py)
use schema-specific keyword branches. Static inspection found that neither
preserves Rhea's complete `ENTRY`, `DEFINITION`, `EQUATION`, `ENZYME` field set.
They also normalize selected values. Routing the Rhea file through one of these
parsers solely because its outer syntax matches KEGG would lose information.

The inspected source snapshots have SHA-256
`13392bd7ba3a302ff74abce2a96cef8e14e0007dfe671b916d2361f9f405aea5`
(Compound) and
`daf75c2c078cded9ee507eab1ff9aeb204e83a6d78852704b6b052cb8300f1ff`
(Enzyme). Biopython is not installed in the registry environment; no dependency
was added. Its presence in the wider ecosystem does not settle the implementation
choice here. Reusing an existing parser should require preservation checks for
the exact supported profile, including unknown tags and repeated blocks.

## Concrete gaps in this registry

The inspected environment has `mlcroissant 1.1.1` and `croissant-baker 0.8.0`.

| Layer | Current behavior | Feature requirement |
|---|---|---|
| `frontend/src/pages/createMetadata/datasetUpload.ts` and TXT detection | TXT resolves to CSV or TSV and requires separator selection. | Recognize KEGG content separately and show a record/field preview. Do not offer a separator for tagged records. |
| `columnCoverageSample.ts` and sampling worker | Quote-aware delimited-row sampling. | Sample complete `ENTRY`…`///` records; retain sparse-field examples without cutting records. |
| Upload models, schemas and capability contract | `logical_format` is CSV or TSV; artifacts are bounded to 1 MiB. | Represent the source grammar separately from any generated artifact format; introduce a versioned record-sampling capability if implemented. |
| `src/core/dataset/upload/tabular_text.py` | Validates TXT as a rectangular CSV/TSV table with a header. | Add a separate validator for tagged records; preserve current table validation. |
| Native format resolver and installed Baker handler registry | No KEGG handler. | A tested inspector/generator path is needed; file-picker changes alone cannot supply support. |
| `src/core/dataset/examples.py` | Shared selection preserves nonblank example spelling. | Reuse `collect_examples` with parsed values; direct column-based source extraction needs an appropriate new reader. |
| `src/core/dataset/upload/reconciliation.py` | Restores source size/hash/URL while keeping generated column extraction; MIME resolves to CSV/TSV. | Preserve source identity and ensure field extraction actually describes that source format. |

Budget the source scan, record size, decompressed bytes, field count and output
size explicitly. If a single complete record cannot fit the artifact limit,
return a specific limitation rather than sending a truncated record. Gzip is
a separate wrapper: `.txt.gz` is currently rejected by the upload capability
contract and needs explicit support, not just another accepted extension.

## Direct Baker support check and native backend decision

Checked the installed release and the latest release available on
[PyPI](https://pypi.org/project/croissant-baker/) on 2026-12-18. The latest is
0.9.0; testing only the installed 0.8.0 would not establish current support.

The 0.9.0 wheel was downloaded into `/tmp`, checked against its PyPI SHA-256
and extracted. Subprocesses used that extracted package through `PYTHONPATH`,
with the existing environment dependencies. Version output and module paths
confirmed which package was executing. The registry dependency, lockfile and
installed environment were not changed. This is an isolated package check,
not verification of every dependency combination supported by 0.9.0.

Wheel: `croissant_baker-0.9.0-py3-none-any.whl`; SHA-256:
`58e1753cc6f4be37209c10774ab3b1bd5f6f7ee3f06ade5e9c19d8fa6fc5d0dc`.

Both runs used the original, unchanged MetaLinks `data/rhea/rhea-reactions.txt`,
SHA-256 `c02e3eace93462985ffa0729b2174112b7fda0a7d9903db9a292e2262923fac9`.
An include filter selected only that file; the misleadingly named protein
mapping was not part of the test.

| Check | Installed 0.8.0 | Latest 0.9.0 |
|---|---|---|
| Direct Python handler selection | No handler | No handler |
| CLI generation, with Creator supplied | Exit 1 | Exit 1 |
| Files scanned / described | 1 / 0 | 1 / 0 |
| Scan report reason | `no_handler` | `no_handler` |
| Output Croissant file created | No | No |

The diagnostic Creator argument used the real curating group's name to pass
the CLI precondition. This is not a successful attribution test: 0.8.0 treats
CLI creators as Person, which is incorrect for the group. No dataset metadata
was emitted or published. The unsupported-format failure remains independent
of Creator validation.

Additional source review found no shipped Rhea/KEGG parser in either package.
The [published supported-format documentation](https://lcp.mit.edu/croissant-baker/user-guide/supported-formats/)
and the [upstream handler registry](https://github.com/MIT-LCP/croissant-baker/blob/main/src/croissant_baker/handlers/registry.py)
also contain no KEGG handler. `--include` only selects files. Field-mapping
options annotate already generated fields with vocabulary/type information;
they do not define a tagged-record grammar. Baker exposes a Python
`register_handler` extension point, but using it here would mean implementing
a new Baker parser, not enabling existing functionality. Converting to CSV
first would similarly change which input Baker is interpreting.

**Conclusion:** neither tested Baker release can generate Croissant metadata
directly from the exact Rhea TXT as shipped. The registry native backend is the
selected implementation target, in accordance with the requested backend policy.

Native is an extension target, not an already working alternative:

- `formats/resolver.py` currently rejects `rhea-reactions.txt`; a reader/handler
  must be added.
- `FormatHandler.croissant_baker_supported` already exists. A native KEGG handler
  can set it to `False`.
- `backends/auto_select.py` selects Native before generation when every selected
  file has a native handler and at least one is marked unsupported by Baker.
  This is capability selection, not retrying failed Baker generation.
- Today, because no KEGG native handler exists, Auto still selects Baker for
  this file. Simply changing the user's generator selection does not add parsing.
- Native already supports Organization creators through structured mappings and
  typed creator strings. A direct builder check retained the curating group as
  `sc:Organization`; fixing Baker's creator handling is not a prerequisite.
- Native's current document builder still emits `extract.column` for every
  inspected field. A KEGG inspector alone is insufficient: source extraction
  must be extended and tested against the original TXT, as discussed below.
- Browser detection, complete-record sampling, server upload validation and
  source reconciliation remain necessary integration work.

Reproduction scripts, package snapshots and machine-readable CLI reports from
this investigation are under `/tmp/rhea-metadata-review/baker-support/`.
No production code or dependency was changed by these checks.

## Croissant compatibility must be demonstrated

[Croissant 1.0](https://github.com/mlcommons/croissant/blob/main/docs/croissant-spec.md)
describes extraction from files and simple transforms, but does not define a
KEGG-specific record parser. The installed loader handles plain text as file
content or lines; the registry's current column extraction does not establish
tagged-record parsing.

An isolated probe declared a `text/plain` KEGG source with `extract.column=ENTRY`
and mapped it to the downloaded local reaction example. `mlcroissant` reported
zero structural errors, with two advisory warnings (missing citation and the
probe's non-semantic version). Iterating the records failed with
`GenerationError` at `Read(source)`. The probe is synthetic metadata, not a new
Rhea dataset or a completed extraction implementation.

This demonstrates a concrete inadequate mapping; it does not prove that no
standards-compatible mapping can be constructed. Any proposed native design
must be tested by actually loading all Rhea records and comparing their values,
not just by passing JSON/schema validation.

Two implementation choices need separate acceptance criteria:

1. **Native original-file support:** keep the TXT as `text/plain`, its original
   content URL and hash, and provide field extraction that genuinely reads its
   tagged records. Prototype portable Croissant loading or explicitly document
   any custom-reader requirement. Do not invent a MIME type or silently claim
   generic `mlcroissant` interoperability.
2. **Explicit derivative export:** accept the original file, preserve it, and
   provide a downloadable CSV or other supported representation with its own
   hash, distribution identity and provenance. Metadata for the derivative must
   use its actual content URL and Creator. A temporary server CSV cannot be
   published as CSV column extraction against the original TXT URL and checksum.

The existing TXT-to-TSV staging mechanism works for an already tabular TXT
because its table semantics remain the same. Tagged-record normalization is a
different operation and cannot reuse that assumption without new evidence.

## Proposed first feature

Use the product label **KEGG flat-file import**, with an explicitly supported
Rhea/KEGG reaction profile. Share the lexical reader so compounds and other
KEGG entry types can be added without another unrelated converter.

The first reviewable implementation should:

1. Detect a consistent 12-column label layout, `ENTRY` starts and complete `///`
   terminators from content; require review if ambiguous with another supported
   interpretation. Do not identify formats from `.txt` or `.dat` alone.
2. Preserve ordered field occurrences and raw value lines in the parser model.
   Distinguish indented labels, continuation lines, missing fields and empty values.
3. Inventory the union of fields across the inspected scope, show exact examples,
   and clearly distinguish sample-derived facts from full-file counts.
4. Present Rhea's four source fields without parsing equation operators, splitting
   EC values, or reproducing the current adapter's biochemical transformations.
5. Demonstrate one honest Croissant representation choice above before claiming
   export support. Preserve required Creator validation and upstream attribution.
6. Handle UTF-8/BOM, LF/CRLF, repeated blocks, unknown fields, inter-record blank
   lines, oversized records and genuinely truncated files with meaningful diagnostics.
7. Verify complete parsed values for all 65,080 Rhea records, including every
   multiline `ENZYME` value, plus real KEGG repeated/nested-field fixtures.
8. Retest existing CSV/TSV and tabular TXT behavior when implementation changes it.

Separate later profiles can cover KEGG compounds, genes and enzymes. UniProt,
GenBank, EMBL and ExPASy ENZYME should use dedicated format readers and fixtures.
Support for one format does not supply the licenses or attribution for datasets
encoded in it; Rhea's data terms cannot be applied to KEGG data merely because
both use the same syntax.

The original investigation did not create an external issue, commit or push.
The subsequent implementation is summarized at the top of this document.
