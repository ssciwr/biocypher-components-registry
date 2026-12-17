# Fallback mapping table attribution

Reviewed 2026-12-17. File: `data/mapping_tables/missing_symbols.csv`.
Version described: `a34441e14e118bd6de95795481478cef6c902461`.
SHA-256: `a5a05d6e272a8c65f2f4c9d7ad6f33ab9a0d186ee47fef0367acadd2c3ff49a9`.

## Evidence

| Revision | Date | Author | Observed change |
|---|---|---|---|
| [1943b61](https://github.com/biocypher/metalinks/commit/1943b61d44d7d04c877558bc9ca87cfff4785daa) | 2024-03-29 | EliasFarr | Introduces the 134-record fallback table. Commit describes patching missing mappings and the problem with automatic mapping calls. |
| [d8ec001](https://github.com/biocypher/metalinks/commit/d8ec00164264348e89d9b249d03378cd625a5875) | 2024-03-31 | EliasFarr | Adds 75 records, producing a 209-record table. |
| [a34441e](https://github.com/biocypher/metalinks/commit/a34441e14e118bd6de95795481478cef6c902461) | 2024-04-15 | EliasFarr | Changes three UniProt assignments. Commit message states that it fixes wrong UniProt and interaction assignments. |

The 2024 [MetalinksDB paper](https://doi.org/10.1093/bib/bbae347), author
contributions section, credits E.F. with data curation. A.D. and D.D. also have
project-wide data-curation credit; this does not establish their individual
contributions to this specific file.

Compared complete CSVs from the pinned Git revisions, preserving row order and
whitespace. The final revision changes physical CSV rows 28–30 only:

| Symbol | Previous value | Current value |
|---|---|---|
| HTR3C | Q9UGM2 | Q8WXA8 |
| HTR3D | Q9Y271 | Q70Z44 |
| HTR3E | Q9Y272 | A5X5Y0 |

The previous version SHA-256 is
`c655b203b57ca79fd6a4bb93f486c6867cdaded95709f92b39b15be8e3cc9d49`.
The initial 134-record version SHA-256 is
`7d1f4c75dc19044d306cd36a2a9edc237828b9c96a8173b8ca20b18d17d58c23`.

These row edits do not resolve all data-quality issues: older conflicting
occurrences remain elsewhere in the table, and the adapters' last-row-wins
behavior is unchanged. No data file was corrected during this investigation.

## Attribution decision

Credit **Elias Farr as Creator of the checked-in, curated version**. This is
supported by file-specific authored content changes and their stated curation
purpose, together with the publication's explicit curation credit. It is not
based solely on publishing a file or needing to satisfy validation.

This supersedes the earlier Publisher-only recommendation. It does not assert
that Elias originated all biological mappings or that all original upstream
sources are known. Do not list CellPhoneDB's paper authors as upstream creators
of this separate mapping table.

For the registry form, Original means direct use of the exact MetaLinks-published
table, with no new copy or transformation made while extracting its metadata.
Earlier repository revisions document its curation history; original upstream
mapping sources remain undocumented. Leave unavailable upstream attribution
blank. Retain License unspecified for the data.

The standalone Croissant is updated with Creator only, following the agreed
rule that a person who creates and publishes this version receives Creator
rather than duplicate Creator/Publisher entries. Its version, date, data hash,
distribution, examples, record sets and source data remain unchanged.
