# Excel dataset uploads

Status: implemented on `feat/excel-workbook-metadata`, using Baker 0.8.0 (2026-12-17).

## Dataset scope

Describe the entire original workbook as one reusable dataset, then embed that
dataset in adapter metadata. Adapter consumption does not determine dataset
coverage: a sheet remains documented even when the current adapter does not read it.

- One original workbook FileObject, retaining its filename, URL, size and SHA-256.
- One RecordSet per tabular sheet, with its exact sheet name and column inventory.
- An inventory accounting for every sheet, including hidden, empty and non-tabular
  sheets; do not fabricate tables or fields for sheets that have none.
- Adapter documentation records which sheets it consumes, separately from dataset
  content. Do not remove sheets or alter the reusable dataset for a particular adapter.

```mermaid
flowchart TD
    A[Adapter metadata] --> D[Reusable dataset: complete workbook]
    D --> F[Original workbook / FileObject]
    D --> R1[Interactions sheet / RecordSet]
    D --> R2[Complexes sheet / RecordSet]
    D --> R3[Receptor-TF sheet / RecordSet]
    R1 --> F
    R2 --> F
    R3 --> F
    A --> U[Adapter usage: reads interactions sheet only]
```

## Platform behavior

Reuse Baker's existing Excel reader and schema inference for `.xlsx`, `.xlsm`
and `.xls`. Initial Excel generation uses Baker; explicit Native requests should
report that Excel is unsupported. Do not add a separate Native Excel parser.

| Responsibility | Required behavior |
|---|---|
| System | Discover all sheets and show their names, visibility, previews and parsing status. |
| User | Review the complete workbook and resolve ambiguous headers or table layouts. |
| System | Generate records for all tabular sheets, regardless of adapter usage. |
| System | Keep examples bound to the correct workbook, sheet and column through the shared example service. |
| System | Preserve original source identity and distinguish temporary artifacts from original bytes. |
| User | Record the adapter's sheet usage independently of the dataset's contents. |

Sheet selection must not silently narrow the metadata scope of an original
workbook. An intentionally exported subset is a separately described derivative,
with its own file identity and changes from parent.

Baker currently emits one FileObject and one RecordSet per readable sheet.
It can skip irregular sheets while successfully describing the remainder.
The platform must detect this partial result, show the affected sheets and
require resolution before treating the workbook's table metadata as complete.
Empty or non-tabular sheets must remain accounted for in the sheet inventory.

Use the supported Croissant representation for dataset tables. Keep sheet and
column bindings internally for previews and examples where Baker does not supply
machine-readable selectors. Do not invent a standard Croissant Excel selector.

## Implementation responsibilities

1. Establish a complete workbook sheet inventory and inspect Baker's output and
   diagnostics against it before accepting a generation result.
2. Resolve ambiguous sheet layouts through a targeted Baker improvement or explicit
   header/table-range interpretation. Preserve original headers and column positions;
   label any generated names as generated. Do not silently drop unnamed data columns.
3. Extend the upload contract, validation and source-identity reconciliation for Excel.
   The existing CSV/TSV-only MIME assignment and sampling strategy cannot be reused
   unchanged for binary workbooks.
4. Add sheet-aware previews and examples to the shared source-processing service.
   Reuse Baker's parsing information and existing reader libraries instead of
   implementing another backend-specific extraction path.
5. Define bounded workbook upload/processing behavior. Current large-file sampling
   only supports delimited text; do not truncate binary XLSX files or represent
   a temporary sampled workbook's hash or row counts as original-source facts.

Baker reads cached formula results without recalculation. It scans at most 1,000
worksheet rows for table inference and can report row-count lower bounds. Full
workbook coverage means every sheet is accounted for; it does not mean every row
has been scanned or counted exactly. Preserve these limits in generated metadata.

## CellPhoneDB acceptance case

| Sheet | Parsed data records | Parsed columns | Current adapter reads it |
|---|---:|---:|---|
| `novel_cellcell_interactions` | 376 | 12 | Yes |
| `novel_complexes` | 187 | 24 | No |
| `CellSign_receptor_TF_links` | 214 | 8 | No |

The first sheet has eight authored headers and four populated columns with blank
headers. Pandas generates names for those four columns. Baker currently skips this
sheet because its table-layout detection cannot resolve the wider rows. The other
two sheets are described successfully. The registry's reviewed handler resolves
the first sheet after header confirmation, preserves the original workbook,
and generates metadata for all three tables with traceable column positions.

Verification must cover the real CellPhoneDB workbook, regular multi-sheet
workbooks, repeated column names across sheets, sparse examples, hidden/empty
sheets, skipped-table diagnostics, cached formulas, source checksums and IDs,
and cleanup on success or failure. Existing CSV/TSV/TXT behavior must continue to pass.

## Implemented upload path

```mermaid
flowchart TD
    Pick[Select files or folder] --> Kind{Source format}
    Kind -->|CSV / TSV / tabular TXT / gzip| Text[Existing text preparation and sampling]
    Kind -->|XLS / XLSX / XLSM| Inspect[Bounded workbook inspection through Baker and its reader libraries]
    Inspect --> Review[User reviews all sheets and confirms ambiguous headers]
    Review --> Complete{Every sheet accounted for?}
    Complete -->|No| Review
    Complete -->|Yes| Binary[Upload complete original workbook]
    Text --> Backend{Generation backend}
    Backend --> Native[Native]
    Backend --> Baker[Baker]
    Binary --> Baker
    Baker --> Shared[Shared examples, attribution and original source reconciliation]
    Native --> Shared
    Shared --> Metadata[Dataset Croissant]
    Metadata --> Adapter[Embed dataset into adapter metadata]
```

Workbook uploads use complete binary files up to 1 MiB, never text samples.
Larger files require the Baker CLI. Inspection and generation run in the existing
bounded worker queue. Limits are 64 sheets, 32 MiB expanded XLSX/XLSM content,
100,000 as the last populated row position per sheet, 512 columns per sheet,
and 1,000,000 inspected cell positions across the workbook.

`POST /api/v1/metadata/workbooks/inspect` accepts raw workbook bytes, filename,
original SHA-256 and worksheet interpretations. The browser shows every sheet,
including hidden, empty and chart sheets. It does not offer sheet exclusion.
Users can confirm a header in rows 1–100 and generate names for blank headers,
or explicitly classify a sheet as non-tabular. Range cropping is not supported.
Generation independently rechecks interpretations and rejects unresolved tables.
Each uploaded workbook must contain at least one table; a workbook containing
only empty or non-tabular sheets cannot be silently skipped during generation.

The original workbook is the distribution FileObject. Each table becomes a
RecordSet. Dataset `hasPart` contains a CreativeWork per sheet, linked to the
workbook, recording its position, visibility, status and confirmed interpretation.
Generated column names retain their original blank header and physical position
in inspection; the exported manifest records generated names and positions.
Temporary normalized workbooks are deleted and never published as source files.
Examples come from cached cell values and remain bound to the correct fields.

For CellPhoneDB, confirm header row 1 on `novel_cellcell_interactions`; its four
blank headers become `column_9` through `column_12`. All three sheets are then
described, with 12, 24 and 8 fields respectively.
