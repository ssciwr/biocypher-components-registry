# Proposal: upload CSV/TSV tables with a .txt filename

Status: implemented for browser uploads. The flow below documents the design;
the Current implementation section records the pre-change baseline.

## Problem and intended behavior

Scientific resources often distribute delimited tables as `.txt`. Cellinker’s
`human-sMOL.txt`, for example, contains a UTF-8 table with 346 records and 13
tab-separated columns. The metadata form currently requires a renamed `.tsv`
copy. Users should be able to select the original file, review the detected
separator, and generate metadata that describes that original file.

Keep three concepts separate:

| Concept | Cellinker example |
|---|---|
| Original source identity | `human-sMOL.txt`, original URL, size and SHA-256 |
| Logical table format | TSV, tab separator, `text/tab-separated-values` |
| Temporary generator input | A private `.tsv` artifact, complete or sampled |

Selecting a separator changes parsing instructions. It does not modify the
source dataset or establish a derivative relationship.

## Scope

- Support uncompressed UTF-8 `.txt` files containing comma- or tab-delimited tables.
- Support both single-file and folder selection, with a choice per included file.
- Detect the separator and allow a CSV/TSV override before creating an upload session.
- Preserve source filenames, URLs, bytes, original checksums and attribution.
- Reuse existing upload budgets, sampling, generation and example extraction.
- Preserve current `.csv`, `.tsv`, `.csv.gz` and `.tsv.gz` behavior.

Defer `.txt.gz`, other separators, non-UTF-8 encodings, fixed-width text,
arbitrary prose, headerless tables and direct CLI `.txt` support. This proposal
targets the browser upload path; it does not add a new public logical format.

## Current implementation

```mermaid
flowchart LR
    A[Select source] --> B[Infer CSV or TSV from extension]
    B --> C[Prepare complete artifact or coverage sample]
    C --> D[Create session and upload]
    D --> E[Store under original relative path]
    E --> F[Baker or Native generation]
    F --> G[Shared field example extraction]
    G --> H[Reconcile original source identity]
    H --> I[Croissant metadata]
    B -->|.txt| X[Unsupported file]
```

Observed in the current working tree:

| Area | Current behavior and implication |
|---|---|
| `MetadataGeneratorFields.tsx` | File picker lists CSV/TSV and compressed variants. |
| `datasetUpload.ts` | `sourceFormat()` resolves extensions; `planEntry()` is synchronous. Detection requires an asynchronous preparation step. |
| `types.ts`, `datasetSourceSelection.ts` | Source selection tracks original files and inclusion; add per-file parsing state here. |
| `sampling.worker.ts`, `columnCoverageSample.ts` | Workers already consume explicit CSV/TSV format and retain rows needed for populated-column examples. Reuse these paths. |
| Upload API and `UploadInventoryEntry` | Already declare `logical_format: csv | tsv` independently of `relative_path`. |
| `upload/service.py` | Stores artifacts under the original relative path. A `.txt` artifact would reach extension-based generation unchanged. |
| `formats/resolver.py`, `backends/auto_select.py` | Native handler resolution and automatic backend selection inspect extensions. Picker changes alone are insufficient. |
| `dataset_uploads.py` | Runs either generator, then applies shared example extraction with an explicit separator. |
| `upload/reconciliation.py` | Restores original names, URLs, size, hash and logical MIME type; matching currently uses original paths or basenames. |

## Proposed user flow

### Interaction with existing CSV/TSV support

```mermaid
flowchart TD
    CSV[.csv] --> C[Logical CSV]
    TSV[.tsv] --> T[Logical TSV]
    TXT[.txt] --> Detect[Detect and review separator]
    Detect --> C
    Detect --> T
    C --> Size{Over 1 MiB?}
    T --> Size
    Size -->|No| Complete[Original complete artifact]
    Size -->|Yes| Sample[Existing coverage sampler]
    CGZ[.csv.gz] --> GSample[Existing gzip coverage sampler]
    TGZ[.tsv.gz] --> GSample
    Complete --> Upload[Existing upload-session API]
    Sample --> Upload
    GSample --> Upload
    Upload --> Prepare[Verify artifacts and stage TXT logical inputs]
    Prepare --> Select{Existing generator selection}
    Select -->|Auto prefers Baker or explicit Baker| Baker[Croissant Baker]
    Select -->|Explicit Native| Native[Native]
    Baker --> Examples[Shared example extraction using mapped artifacts]
    Native --> Examples
    Examples --> Reconcile[Restore original filename, URL, size and checksum]
    Reconcile --> Export[Croissant with logical CSV or TSV MIME type]
```

CSV/TSV and their gzip variants keep their existing generator paths. TXT
artifacts are moved to unique paths with logical extensions. The private
path-to-entry mapping supplies both the shared extractor and reconciliation.
When a session includes TXT, generated record-set and field IDs are reconciled
into distinct entry-based namespaces, including its CSV/TSV files, to avoid
collisions between repeated stems. FileObject references remain connected to
their corresponding original sources. No generation fallback is introduced.

After selecting a `.txt` file, display a compact source-level control:

```text
human-sMOL.txt
Separator: Tab (detected)     [Tab / Comma]
Preview: 13 columns
```

Show a small parsed preview so users can assess the result. For ambiguous data,
show “Choose the separator to read this table” and require a selection. For a
folder, attach this control to each included `.txt` entry; excluded files do not
block generation. Clear stale detection and previews when the source changes.

```mermaid
flowchart TD
    A[Select an included .txt file] --> B[Inspect bounded UTF-8 prefix in worker]
    B --> C[Parse complete records with comma and tab candidates]
    C --> D{One candidate clearly fits?}
    D -->|Yes| E[Show detected separator and preview]
    D -->|No| F[Require separator selection]
    E --> G[User keeps or overrides separator]
    F --> G
    G --> H{Selected interpretation is valid?}
    H -->|No| I[Explain problem and allow correction or exclusion]
    H -->|Yes| J[Prepare using existing CSV or TSV pipeline]
```

Helpers should use plain language, for example:

- “Tab-separated table detected. Your original filename is preserved.”
- “Choose Tab or Comma to read this table.”
- “Rows have different numbers of columns. Check the separator or file.”
- “This text file does not appear to contain a CSV or TSV table.”

The form need not expose generator aliases or backend names.

## Detection and validation rules

Implement one browser detection utility, called through the worker, using the
existing quote-aware CSV parser. Start with a proposed 256 KiB/50 complete-record
detection budget; make these named constants and tune them with fixtures.

1. Decode strictly as UTF-8. Permit a UTF-8 BOM for parsing while retaining
   original bytes and hash. Support LF and CRLF.
2. Evaluate only comma and tab candidates, respecting quoted delimiters and
   quoted newlines. Never count raw delimiter characters to select the format.
3. Use a header and at least one complete data record with consistent width of
   two or more columns to make an automatic suggestion. Reject malformed quoting
   in the evaluated complete records. Ignore an unfinished trailing record in a
   bounded prefix rather than treating it as malformed.
4. If exactly one candidate fits, suggest it. If both fit, neither fits, or the
   budget ends before sufficient records are available, do not silently guess.
   Let the user choose and validate that interpretation. Explain when the file
   cannot be assessed within the browser limit.
5. In this initial scope, require a header, at least two columns and at least one
   data record for `.txt`, including manual overrides. Header-only and single-column
   text remain unsupported; there is insufficient structure to distinguish prose.
6. Require nonblank, distinct header labels for new `.txt` inputs. Preserve their
   exact text; do not silently trim or rename columns. Report invalid headers.
7. Freeze the selected logical format before sampling and session creation.
   Changing it requires rebuilding the preview, sample and upload inventory.

Detection establishes an interpretation of a prefix, not validity of the entire
source. Preserve the existing coverage-sampling scan: it can stop after its
coverage and prefix conditions are satisfied. Do not claim that later, unread
records were validated. The server validates the complete uploaded artifact;
for sampled sources this is the sample, not the full original file.

## Common generation preparation

Keep `logical_format` as `csv | tsv`. Do not add `txt` as a logical format and do
not implement a second extractor for a particular backend.

Before either generator runs, stage each `.txt` upload artifact at an internal
path with the selected logical extension. Use entry-specific directories, for
example `entry-7/table.tsv`, and keep only the staged generation inputs in the
generator input tree. This avoids collisions when a folder contains both
`table.txt` and `table.tsv`, or repeated basenames in different directories.

The complete-file artifact retains the original bytes. Sample artifacts keep
their existing serialized representation and separate artifact hash. Staging
may move an artifact within session scratch rather than duplicating it; it must
stay within existing storage accounting and cleanup rules.

Store the mapping from artifact path to original entry on the server. Never ask
the browser to supply a filesystem staging path. Extend source matching to use
that explicit mapping before legacy matching; do not rely on basenames after
aliasing. Keep public file identifiers stable and collision-free and verify all
record-set and field references still point to their corresponding FileObject.
All path-like output values must be reconciled or rejected before export.

```mermaid
flowchart LR
    A[Original .txt identity] --> B[Upload entry with selected CSV or TSV format]
    B --> C[Validate uploaded artifact]
    C --> D[Shared staging and explicit entry mapping]
    D --> E[Private .csv or .tsv generator input]
    E --> F[Baker]
    E --> G[Native]
    F --> H[Shared example extraction using staged path]
    G --> H
    H --> I[Reconcile via entry mapping]
    A --> I
    I --> J[Original .txt name and URL, logical MIME, original SHA-256]
```

This proposal makes no assumption that Baker directly supports `.txt`. Before
implementation, verify staging and reconciliation against the installed Baker
version using real generated output, including file IDs and field references.
Both generators then receive the CSV/TSV inputs already supported by the upload
workflow. No extension changes are required in Native’s public format resolver
for this browser-only feature.

## API contract and server checks

An existing inventory shape can describe Cellinker without a new required field:

```json
{
  "entry_id": "entry-1",
  "relative_path": "human-sMOL.txt",
  "original_size": 45703,
  "logical_format": "tsv",
  "artifact_mode": "complete",
  "strategy": "complete-file-v1",
  "artifact_size": 45703
}
```

Original and artifact checksums continue through the existing upload protocol;
they are not invented from this inventory. Keep parsing selection and detection
status in the frontend; the server only needs the chosen logical format.

For new `.txt` entries, validate extension/format/compression combinations and
validate the artifact as the declared table before generation. A browser claim
alone is insufficient. Use one common server-side validation helper with explicit
delimiter selection, strict UTF-8 and quote-aware parsing. Do not redetect and
silently replace the user’s selected format. Preserve all existing byte, row,
time and session limits; bound parser field sizes and honor cancellation.

The Python and browser implementations run in separate environments. Align their
parsing decisions with shared test fixtures and expected outcomes. This helper
validates inputs; field example extraction remains the existing shared service.

On unsupported or invalid input, return a source-specific, actionable validation
error through the existing error contract, with no scratch paths in the message.
Malformed artifacts must fail before invoking either generator. Existing clients
continue to send the same CSV/TSV inventory. No new endpoint is proposed; update
OpenAPI and generated clients only if implementation changes public schemas.

## Work plan

| Step | Work | Completion evidence |
|---|---|---|
| 1. Confirm generator behavior | Exercise staged CSV/TSV inputs with installed Baker and Native; inspect IDs, URLs and record references. | A tested mapping design with no unresolved alias leaks. |
| 2. Add source interpretation | Extend per-file selection state; add worker detection, preview and separator control; make entry planning await resolved formats. | Cellinker preview shows 13 columns and Tab; ambiguous input requires selection. |
| 3. Add common server preparation | Add `.txt` validation, internal artifact mapping, staging, example source lookup and reconciliation. | Both generators consume the same staged input and restore original identity. |
| 4. Integrate and document | Expand picker/helper text; update upload contract documentation; keep existing sampling and hash paths. | Single-file and mixed-folder upload work within existing limits. |
| 5. Verify acceptance cases | Run targeted frontend/backend checks and real generator integration checks. | Acceptance matrix below passes. |

Likely implementation locations:

- Frontend: `types.ts`, `datasetSourceSelection.ts`, `MetadataGeneratorFields.tsx`,
  `datasetUpload.ts`, and a detection utility/worker entry point. Reuse
  `sampling.worker.ts` and `columnCoverageSample.ts`.
- Backend: `upload/models.py`, `upload/service.py`, `upload/reconciliation.py`,
  a common artifact validator/staging helper, and `api/routers/dataset_uploads.py`.
- Verification: existing upload, reconciliation, sampling and field-example test
  suites, plus focused fixtures for ambiguous and malformed text.
- Documentation: `frontend_api_contract.md` and applicable upload help text.

## Acceptance matrix

| Case | Expected result |
|---|---|
| Original Cellinker `human-sMOL.txt` | Detect Tab; 13 exact headers and 346 records in complete artifact; original filename, size, URL and SHA-256 exported. |
| Comma-delimited `.txt` with quoted commas/newlines | Detect Comma; quoted content stays within its field. |
| Both delimiter interpretations fit | Require selection and show the corresponding preview; no silent preference. |
| Override a suggestion | Rebuild parsing plan and artifact; server uses the explicitly selected format. |
| Prose, binary data, invalid UTF-8, malformed quotes | Clear error; no generation call. |
| Header-only, single-column, duplicate/blank headers | Explain unsupported or invalid structure for new `.txt` uploads. |
| Detection budget cuts a quoted record | No false malformed-record error; selection or bounded-inspection message. |
| LF, CRLF and UTF-8 BOM | Parse consistently; full original bytes and checksum stay unchanged. |
| `.txt` exceeds 1 MiB; a populated column appears late | Existing bounded coverage sample retains that column’s example; sample hash is never exported as source hash. |
| Mixed folders, repeated basenames, `table.txt` plus `table.tsv` | Unique mapping, no overwrite, all fields bound to the right source; excluded entries do not block upload. |
| Complete and sampled uploads through each generator | Equivalent source identity and shared field examples; output references resolve and no private paths leak. |
| Existing CSV/TSV and gzip uploads | Existing acceptance, selection and sampling behavior passes regression checks. |
| Cancellation, timeout or generation failure | All staged artifacts are cleaned up under existing session lifecycle rules. |

Release backend support before enabling `.txt` in the UI when deployments are
separate. Start with targeted integration tests and a manual Cellinker upload.
If the UI is disabled during rollback, retain backend handling long enough for
admitted sessions to complete. Metadata status is updated only after actual
adapter-specific Croissant metadata exists.
