# Task 1: browser MAT reader evaluation

Date: 2026-12-29. Branch: `feat/matlab-files-support`; initially clean.
This records the task-1 reader investigation, **not production MAT support**. Application
package/lockfiles, frontend behavior, backend and original datasets are unchanged.

## Decision

Use **h5wasm 0.11.1 as the candidate HDF5 substrate for v7.3**, loaded lazily
inside a disposable worker, with a separate MATLAB semantics adapter. Implement
an independently written, metadata-first v4/Level-5 reader against the format
specification for task 2. None of the evaluated libraries provides the required
bounded, type/shape-preserving inspector across all MAT versions. Do not copy
mat-for-js implementation into this MIT project: it is GPL-3.0-or-later.
This decision does not certify general compatibility or memory safety.

## Candidates and measured results

| Reader | v4 | Level 5 (MATLAB v5–7.2 file format) | v7.3 | Outcome |
| --- | --- | --- | --- | --- |
| [mat-for-js 1.1.0](https://github.com/KovacsGG/mat4js) | Rejects Octave LE and MATLAB BE fixtures | Reads uncompressed/compressed numeric data, structures, cells, sparse coordinates and complex values; **corrupts Octave character data** | Explicit unsupported error | Reject as production inspector |
| [h5wasm 0.11.1](https://github.com/usnistgov/h5wasm) | Not HDF5 | Not HDF5 | Reads MATLAB-produced and hdf5storage fixtures; dimensions, attributes, nested groups, cell references, complex values and exact uint64 accessible | Preferred substrate, needs adapter and limits |
| [jsfive 0.4.2](https://github.com/usnistgov/jsfive) | Rejects | Rejects | Both files fail with `unsupported superblock version: 46` through its direct ArrayBuffer API | Reject for this implementation |

MATLAB release 7.4 in an upstream filename is a **software release**, not a MAT
format version: its `testdouble` fixture is compressed Level 5; `testhdf5` is
v7.3. The SOL2 Level-5 fixture is big-endian. SciPy's writer emits little-endian
files even when passed a big-endian input array; its fixture is not a BE test.

### Important limitations

- mat-for-js converts vectors to flat arrays, drops empty-array shape (0×3
  becomes `[]`), and exposes no numeric class metadata. Logical `[true,false]`
  becomes indistinguishable from numeric `[1,0]`. `hello` from both Octave
  v6/v7 becomes `h攀e氀l氀l漀o\u0000`. Merely opening a file is not a pass.
- It eagerly reads the entire ArrayBuffer and inflates compressed elements.
  There are no caller-controlled decompressed-byte, depth or node budgets.
  Unsupported class objects throw; that is an observed rejection, not support.
- h5wasm WORKERFS accepts the browser File without first copying its entire
  contents to MEMFS. Hyperslabs returned three values from a nine-element
  MATLAB dataset while retaining the complete HDF5 shape. This does **not**
  prove a hard memory bound: compressed chunks, HDF5 caches, attributes and
  group enumeration may allocate more than the returned example.
- HDF5 dimensions are reversed relative to MATLAB, logical values need class
  attributes, character arrays need decoding, empty arrays encode dimensions
  in a payload, complex values are compound fields, and cells contain object
  references. `#refs#` must not become a user variable. Cycles/shared references
  need visited-object tracking. Do not label raw HDF5 traversal as MAT support.
- Octave `save -hdf5` opens in both HDF5 libraries but uses an **Octave-native**
  schema, not MATLAB v7.3. Octave 8.4 does not write MATLAB v7.3. Its native
  binary/text formats also must not be accepted just because the suffix is `.mat`.
- jsfive was tested on intact files only; no slicing off the MAT user block,
  file truncation or extension substitution was used to force acceptance.
- h5wasm and jsfive carry NIST notices and third-party notices; retain them when
  shipping. WASM deployment and browser CSP must be tested in the actual app.

## Recorded evaluation evidence

[Recorded Chromium results](./matlab_reader_results.chromium.json) contain the
original Chromium 150 / Electron 43 run: **36 reader/file runs, 46 semantic
checks: 40 passed and 6 candidate failures**, with no watchdog timeouts.
The failures were character decoding and logical distinction for both Octave
v6/v7 with mat-for-js, and rejection of both v7.3 fixtures by jsfive.

Each reader/file pair ran in a separate module worker with a 10-second watchdog.
The h5wasm adapter used WORKERFS, hyperslab reads and reference dereferencing.
No file bytes were submitted to a backend. The fixture files were constructed
as browser File objects; the application file picker was not tested.

The temporary Cypress check passed in Electron 138 by verifying all expected
outcomes, including those six failures. This is historical evaluation evidence,
not a currently runnable or passing application MAT test suite.

The standalone harness, candidate package/lockfile, separate Cypress configuration
and fixture-generation scripts were removed after the investigation. They do not
belong to the production feature. The recorded comparison cannot be rerun with a
repository command now; future automated tests must exercise the actual MAT
implementation through the existing frontend test tooling.

Existing frontend baseline at evaluation: **22 test files passed; 200 tests
passed, 1 skipped**. Backend and CSV/Rhea end-to-end testing were not performed
for task 1. No general MAT compatibility or memory-safety claim follows from
these limited checks.

## Reusable test fixtures

The unchanged binary inputs, their expected contents, writer versions and upstream
license are retained in [frontend test fixtures](../../../frontend/cypress/fixtures/mat/README.md).
They are small, independent test data, not truncated or renamed original datasets.
They are available for the implementation tests; no production MAT tests exist yet.

## Remaining coverage and task-2 acceptance gates

Untested: Firefox/Safari, very large files, compression bombs, allocation ceilings,
HDF5 filter plugins, external links, reference cycles, sparse v7.3, every integer
width, Unicode variants, tables/timetables, strings-as-objects, function handles,
opaque/MCOS objects, malformed internal lengths/offsets and all nesting extremes.
A single malformed-input rejection does not establish parser robustness.

Task 2 must add signature dispatch, checked lengths/dimensions, explicit unsupported
variants/types, file/decompressed/chunk/attribute budgets, depth/node/example caps,
worker timeout/cancellation and visible partial-inspection reasons. File size caps
alone cannot bound decompression. Limit enumeration **before** materialization;
worker termination alone is not a reliable memory cap. If safe bounded access is
not possible, return an incomplete/unsupported inspection instead of reading it.
Preserve filename, original size, Content URL and a browser-calculated hash of the
whole original; a capped preview is not a capped hash. Only the bounded summary
will eventually reach the backend, which cannot verify the unseen original.

## Placement of implementation work

Keep investigation prose and recorded evidence here, alongside the
[KEGG investigation](./kegg_flat_file_upload_investigation.md). Do not keep executable
harnesses or dependency packages in documentation.

MAT inspectors, workers and colocated unit tests belong beside existing inspection
code in [createMetadata](../../../frontend/src/pages/createMetadata/). Browser
workflow tests belong in [Cypress e2e](../../../frontend/cypress/e2e/), using the
existing frontend package and configuration. Add code only when needed by the
feature or its implementation tests; no separate evaluation framework is retained.
