# Trace path-prefix redaction

The seven originals are held outside this repository. Each JSON trace replaces
only the home-directory prefix matched by the JavaScript regular expression
`/\/Users\/[^/\s"\\]+\//g` with the literal `<home>/`. All other bytes,
including temporary paths without a user name, remain unchanged. Line numbers
are one-based. SHA-256 values cover complete files.

| File in results/ | Original SHA-256 | Redacted SHA-256 | Lines |
| --- | --- | --- | --- |
| `trace-2026-11-24T16-29-22-980Z.json` | `e8b5e5b28e3270d5c4811bf1301d706296b44b628fddf04f9e93c7e26da35aa2` | `54ca0d0a3bc3706f785276bd7240ab4d41f9211e0dcd5e495c7cf9e923706f41` | 33,40 |
| `trace-2026-11-24T16-29-23-013Z.json` | `67e3d548fd64fcaa81d32711cb0bc54a657332dbd50e4b04fb8817ee58e8a740` | `43f875c1df785bae87b8eb8ac81dd8e8e011ed422509262b907c204e2e51eefa` | 33,40 |
| `trace-2026-11-24T16-29-32-468Z.json` | `c3811d727b9b8c5ada57d236aafb2e9e876b0a801bd3b65a55844c768a725169` | `df2c4bb2eb25531308b9fb0e290e474362681c4ac9ae1aec4aa7d3a8138fcc0c` | 33,40 |
| `trace-2026-11-24T16-29-32-504Z.json` | `df24ab301814f270bb27a6929a72e47a1df84b497fc98241d2bf905cca398d17` | `051b1302d0cda31cc7a5020318abe276bd1b620c19d1d1001e840d5c4c06f331` | 33,40 |
| `trace-2026-11-24T23-16-29-777Z.json` | `615a0c024babbceb73d8015b82f3a35ad7287f89a0a14cf301cd7e34db8f610e` | `e10041099355e6aaed1c021dbbe892bc4c3165555a056a844d8412a7d210048d` | 14,21 |
| `trace-2026-11-24T23-17-25-823Z.json` | `75eb062fc041047ac6ac94becbeabac12eac9240e28abe91a9c3333fc860bbe6` | `897cf4add8699a8bffac487579427e38f982956dd6811c631b592b36ec8ed868` | 14,21 |
| `trace-2026-11-24T23-18-59-925Z.json` | `90af85e90a67c13905710d2ead2cdc9f0d50630440a40135b42ac5504126b984` | `41c46bc0e1ab707a9b3b15f7ee971f1e7486c1b81bbd4251a8decedacaa49cb4` | 14,21 |

With the original directory available, run
`FLEET_PROOF_TRACE_ORIGINALS=<directory> node --test tests/redaction-check.mjs`.
The test checks both hashes, changed lines, exact re-derived bytes, and the
run ID, spend and survivor fields.
