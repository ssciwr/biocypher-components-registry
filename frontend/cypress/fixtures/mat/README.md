# MAT inspection fixtures

Small, unchanged inputs retained from the [reader investigation](../../../../sdlc_docs/b_design/frontend/matlab_file_upload_investigation.md)
for tests of the future browser inspector. These are test data, not application
code. No current production MAT test consumes them yet.

## Provenance and expected contents

| Files | Origin | Test purpose / expected content |
| --- | --- | --- |
| `octave-v4.mat` | GNU Octave 8.4.0, `save -v4` | Dense 2×3 `[1 2 3; 4 5 6]`, complex `[1+2i 3-4i]`, sparse 3×4 with (1,2)=7 and (3,1)=9, character `hello` |
| `octave-v6.mat`, `octave-v7.mat` | GNU Octave 8.4.0, `save -v6` / `save -v7` | Same values plus logical `[true false]`, int16 `[-3 4]`, uint64 `[1 2]`, empty 0×3, cells, nested structs, struct arrays; uncompressed/compressed Level 5 |
| `octave-native-hdf5.mat` | GNU Octave 8.4.0, `save -hdf5` | Dense and nested model; negative control: Octave-native HDF5 is not MATLAB v7.3 |
| `scipy-v5.mat` | SciPy 1.16.3 `savemat` | Little-endian Level 5, dense 2×3 `[1 2 3; 4 5 6]` |
| `hdf5storage-v73.mat` | hdf5storage 0.2.2 `savemat`, format 7.3, h5py 3.16.0, no Python metadata | Dense, nested struct, referenced cells, logical, chars, complex, empty; exact uint64 9007199254740993 |
| `unsupported-object.mat` | SciPy 1.16.3 `savemat` with `MatlabObject` | Class `ExampleClass`, field `value=42`; unsupported-class handling |
| `malformed.mat` | Independently authored 16 bytes | `Not a MAT file` followed by NUL and FF; malformed-input rejection |
| `testdouble_4.2c_SOL2.mat` | SciPy upstream MATLAB fixture | MATLAB-produced big-endian v4 numeric vector |
| `testdouble_6.1_SOL2.mat` | SciPy upstream MATLAB fixture | MATLAB-produced big-endian Level-5 numeric vector |
| `testdouble_7.4_GLNX86.mat` | SciPy upstream MATLAB fixture | MATLAB-produced compressed Level-5 numeric vector |
| `testhdf5_7.4_GLNX86.mat` | SciPy upstream MATLAB fixture | MATLAB-produced v7.3 numeric vector |

Sparse coordinates above are one-based MATLAB indices. The upstream numeric
vectors contain 0 through 2π in steps of π/4. The `7.4` suffix is the MATLAB
software release, not the MAT format version.

The Octave v6/v7 `cells` array is 2×2: first row `'alpha'`, `[8 9]`; second row
struct `leaf=42`, logical true. `model` has `name='tiny'`, `nested.value=[10 20]`
and those cells. `records` has two structs: id 1/name `'one'`, id 2/name `'two'`.
The v7.3 fixture has `model.nested.value=[10 20]`, cells `'alpha'` and `[8 9]`,
flags `[true false]`, label `'hello'`, z `[1+2i 3-4i]`, empty 0×3 and the uint64
value above. Dense values match the Octave fixtures.

The four `test*` files were copied byte-for-byte from
[SciPy v1.16.3 MATLAB test data](https://github.com/scipy/scipy/tree/v1.16.3/scipy/io/matlab/tests/data).
Their [BSD license](./SCIPY-LICENSE.txt) is retained. Other fixtures were authored
for this project, independently of any original dataset. No fixture was made by
truncating a dataset or changing its extension. Generation scripts are not retained;
the checked-in files are the fixed test inputs, not regenerated during tests.

Verify all 12 files from the repository root:

```sh
sha256sum -c frontend/cypress/fixtures/mat/SHA256SUMS
```
