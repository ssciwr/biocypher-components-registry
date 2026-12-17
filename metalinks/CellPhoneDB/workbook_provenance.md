# CellPhoneDB workbook provenance

Reviewed 2026-12-17. Conclusion: **Modified derivative**, with at least two
identifiable upstream components. A broader history search located the earlier
MetaLinks workbook under a different path; the current version retains all its
records and appends 147 interactions. The earlier workbook is a verified preceding repository version; this alone
does not establish the definitive immediate parent or explain external provenance.
Its original preparation procedure remains unlocated.

## Exact MetaLinks artifact

- File: `data/CellphoneDB/Cellphone_suptab4_curated.xlsx`
- Size: 229248 bytes.
- SHA-256: `9b7e26d05518c2f336acfb79a7db9647cd34bc7886345a65fd55150767e8dea0`.
- First added by EliasFarr on 2024-03-31 in
  [d8ec00164264348e89d9b249d03378cd625a5875](https://github.com/biocypher/metalinks/commit/d8ec00164264348e89d9b249d03378cd625a5875),
  message “add cellphonedb v5 and scconnect”. No subsequent change to this path
  appears in the checked local history.
- Raw `docProps/core.xml`: lastModifiedBy `Elias Farr`, modified
  `2024-03-31T20:04:42Z`; creator and created date are absent/blank.
  These properties support editing attribution but do not establish which changes
  that person made or the entire preparation history.

## Earlier MetaLinks base version and documented update

The July 2023 workbook was stored at `data/Cellphone_suptab4_curated.xlsx`.
[Commit 616f2c68bd276119cc4398ed4fb8a0f90e392e1a](https://github.com/biocypher/metalinks/commit/616f2c68bd276119cc4398ed4fb8a0f90e392e1a)
added it on 2023-07-11 with message “new files”, authored by EliasFarr.

[Exact earlier workbook](https://raw.githubusercontent.com/biocypher/metalinks/616f2c68bd276119cc4398ed4fb8a0f90e392e1a/data/Cellphone_suptab4_curated.xlsx).
SHA-256: `aaf04789746b281572fb804a4dfb5dc773b1e9867a94707cd0696ce09c4b607d`;
size: 198278 bytes. The same bytes persisted at this path immediately before
the March 2024 update (`1943b61`, parent of `d8ec001`).

Comparison with the current workbook:

- All 229 earlier interaction rows are retained unchanged, in the same order,
  as the exact prefix of the 376-row current interaction sheet.
- Exactly 147 interaction rows are appended, all labelled `JCranley`.
- All other sheet headers and cached cell values are unchanged.
- The update deletes the old root-level path and adds the updated workbook under
  `data/CellphoneDB/`.

This corrects the earlier investigation, which followed only the current path:
Git did not identify this edited binary move as a rename. The earlier version documents repository version history, but should not be
asserted as the definitive immediate parent. The v5.0.0 interaction CSV matches
the appended content; the complete external preparation history is unresolved. The origins of the 2023
workbook's HMDB assignments and `Efarr` curation remain unresolved.

The repository README provides reproduction instructions and links to Zenodo,
but contains no CellPhoneDB-specific source or curation description in the
checked current or historical README versions. The adapter explains runtime
processing of the prepared workbook, not its historical creation. No preparation
script or notebook was found in the checked current/historical file inventories.
The linked Zenodo archives could not be inspected in this check (HTTP errors);
this finding does not establish that no documentation exists there.

## Upstream component 1: published CellPhoneDB v4 supplementary workbook

Garcia-Alonso L, Lorenzi V, et al. *Single-cell roadmap of human gonadal
 development*. Nature (2022). DOI:
[10.1038/s41586-022-04918-4](https://doi.org/10.1038/s41586-022-04918-4).

[Supplementary Tables archive](https://static-content.springer.com/esm/art%3A10.1038%2Fs41586-022-04918-4/MediaObjects/41586_2022_4918_MOESM3_ESM.zip)
contains `2021-05-07278C-Supplementary_Table11.xlsx`.
The included legends explicitly identify Table 11 as “CellphoneDB v4 database
and CellSign”: A, new curated ligand–receptor interactions; B, complexes; C,
receptor–TF interactions.

- Archive SHA-256: `7d28d3f92e701f581e744576f103c3621f21590dd8ff5a41700bc359d8e6f513`.
- Extracted Table 11 SHA-256: `b0bb8dcdc36bd0d04f9f4e7afc82232bf1796130a2dd4f6bedfaad93dccda9db`.

| Sheet | Published Table 11 | MetaLinks | Comparison |
|---|---:|---:|---|
| `novel_cellcell_interactions` | 1859 records, 8 populated columns | 376 records, 12 populated columns | Different records, schema and values; not a simple unchanged copy. |
| `novel_complexes` | 187 records, 24 columns | 187 records, 24 columns | Headers, row order and all cached cell values match. |
| `CellSign_receptor_TF_links` | 214 records, 8 columns | 214 records, 8 columns | Headers, row order and all cached cell values match. |

The published interaction sheet contains 1664 `is_ppi=True` and 195
`is_ppi=False` records. MetaLinks has 376 records, all `False`; it is not simply
the published non-PPI subset. The third header is `protein_name_a` in Table 11
and `Chebi/HMDB_name_a` in MetaLinks, populated with HMDB accessions.

## Upstream component 2: CellPhoneDB data v5.0.0

[Release v5.0.0](https://github.com/ventolab/cellphonedb-data/releases/tag/v5.0.0),
pinned commit `71ffa8a163389913907d40993bec2821a111f64d` (2023-10-31).
[Interaction input CSV](https://raw.githubusercontent.com/ventolab/cellphonedb-data/71ffa8a163389913907d40993bec2821a111f64d/data/interaction_input.csv).

MetaLinks interaction-sheet curator values are `LGarciaAlonso` (181),
`JCranley` (147), and `Efarr` (48). These are row-level labels, not a complete
list of authors of the prepared workbook.

All 147 `JCranley` rows match a `(partner_a, partner_b)` pair in the pinned
v5.0.0 input. For every one of these rows, source, annotation strategy, is_ppi
and curator agree. The four populated unnamed columns I–L match:

| Physical MetaLinks column | Registry-generated name | v5.0.0 field matched in all 147 rows |
|---|---|---|
| I | `column_9` | `version` |
| J | `column_10` | `interactors` |
| K | `column_11` | `classification` |
| L | `column_12` | `directionality` |

Column I also has a free-text note in another row; do not rename the entire
column `version` without documenting that mixed content.

For those 147 rows, MetaLinks differs from v5.0.0 in 38 `protein_name_b` cells
and supplies HMDB accessions where v5.0.0 `protein_name_a` is blank. The same
147 pairs do not all match v4.1.0 (123 do), so the text `CellPhoneDBcore4.1`
in an annotation does not establish that v4.1.0 was the downloaded release.
The matching v5.0.0 content may also occur in another revision; the comparison
establishes a matching published source, not a unique download event.

None of the 48 `Efarr` rows has a matching exact ligand–receptor pair in either
the v4.1.0 or v5.0.0 input under its stored identifiers. This does not prove that
those biological interactions were absent from all earlier resources.

## Method and boundaries

Downloaded the publisher's archive and compared complete sheets using openpyxl
with `read_only=True, data_only=True`. Ignored completely blank rows and trailing
blank cells; retained populated column positions, row order, headers, whitespace
and cached values. Numeric `1.0` and `1` compare equal; this is cell-value
equality, not identical formatting, formulas or XLSX bytes. Compared CSVs from
pinned Git revisions by exact stored partner pairs, then compared shared fields.
No fuzzy biological identifier matching was used.

The current and historical trees of `ventolab/CellphoneDB` and
`ventolab/cellphonedb-data` did not reveal the XLSX filename. No historical
transformation script or explicit download reference was found in the inspected
MetaLinks sources. The filename `suptab4` alone does not identify a publication's
Supplementary Table 4. The v5 paper alone also does not identify this exact file.

## Metadata decisions

- Source relationship: **Modified derivative**.
- Identifiable upstream inputs: the published 2022 Table 11 workbook and matching
  v5.0.0 interaction data above.
- Parent dataset URL: unresolved. The July 2023 workbook is a verified earlier
  repository version, but cannot resolve the external provenance or be asserted
  as the definitive immediate parent. Preserve the 2022 supplementary workbook
  and v5.0.0 CSV links as identifiable upstream components, without asserting
  either as the sole parent of the whole dataset. Create one dataset entry for
  the complete workbook, not one upload entry per upstream reference.
- Changes from the earlier MetaLinks base: append 147 interaction rows,
  adding populated annotation columns J–L and further content in I; retain all
  229 base rows and the other two sheets unchanged in cached values. Earlier
  preparation changes relative to CellPhoneDB sources are documented separately;
  scripts and full preparation authorship remain unverified.
- Credit Elias Farr as Creator of this curated MetaLinks version, based on the
  authored workbook update, lastModifiedBy, 48 Efarr-labelled rows and the project
  paper’s explicit E.F. data-curation credit. This combined evidence supports the
  role without establishing every historical preparation step or original record.
  Under the agreed convention, omit a duplicate Publisher entry for the same person.
- Retain License unspecified for the exact assembled MetaLinks workbook pending
  a separate review of the upstream data terms and modifications. Software MIT
  is not evidence that the whole workbook has that license.

## Attribution of the identified upstream workbook

Credit the 22 authors listed in the [publication record](https://pubmed.ncbi.nlm.nih.gov/35794482/)
as authors of the published Table 11 source, using the form's Upstream creator
role. The inventory records each author with the specific Table 11 source and
publication evidence. This credits publication authorship, not an asserted
individual contribution to each worksheet. Do not assign those people as Creator
of the modified MetaLinks version or as authors of the separate v5 input by
inheritance. A citation alone does not populate structured upstream attribution.
Combined version-specific and publication evidence supports Elias Farr as the current dataset Creator. The fallback table's
upstream authors remain unverified and must not inherit the CellPhoneDB credits.
