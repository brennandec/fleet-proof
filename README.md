# FLEET-PROOF

FLEET-PROOF takes a JSON failure record and attempts to produce a patch and
an evidence trace. A run can also report an honest failure or abort at a gate.
The local checker applies candidate patches to copies and runs the record's
probe; a passing probe is not proof that a patch fixes every case. [1]

## Recorded run

```sh
npm run recorded-run
```

This command uses recorded responses and journals zero model spend. `npm test`
runs the test files. The runner reads a failure record from a file; it does not
accept pasted test text directly. Dependencies named by a record can require
installation. [1]

## What E2 ran

E2 used `muse-ember-1.0` through the Meta Model API. The E2 runner and launcher
bytes are in commit `5c45b941d36ed0160252611ca7f5ea4e2605b373`:
`src/run.js`, `src/harness.mjs`, `scripts/run-batch.mjs`, and
`scripts/batch-fixture-source.mjs`. The runner:

- asks for a reproduction spec and checks the expected output substring;
- attempts bounded reductions, without claiming a globally minimal input;
- runs a candidate swarm; a candidate may request one bounded repository-file
  read, followed by one final model call. The local harness serves the read;
- asks the model for property descriptions, then runs the existing record probe
  on the unpatched copy before judging patches with that same probe;
- writes a trace for completed runs; a gate error can instead abort the run. [2]

The current launcher uses `FLEET_PROOF_LEDGER` when set, or the repository's
`results/spend-ledger.jsonl` otherwise, for both live and recorded runs. Its
Python environments are not committed, and this repository has no script to build them. [2]

## E2 results

The local E2 log records **50 completed, distinct items**: **18** had at least
one surviving candidate and **32** reported honest failure. The survivor items
contain **46** surviving candidates in total; a survivor means the patch passed
the recorded probe, not that it is a generally verified fix. The initial attempt
at item `1f3923a999` aborted; its completed rerun is included among the 50.
The abort is retained in the log and included in the spend total. [3]

The ledger records **403 live calls** and **$0.5102 estimated cost** for the E2
attempts, including the abort. The ledger is an estimate derived from recorded
usage, not a provider bill. Provider-billed totals and the Meta Usage screenshot
have not been independently verified. [3]

The table names the survivor fixtures by the first characters of each mined
commit, the test subject, the number of surviving candidates, and the run ID.
Each ID connects to the local ledger and the corresponding E2 trace. [3]

| Fixture | Subject | Survivors | Run ID |
| --- | --- | ---: | --- |
| `0832e77b14` | Import error within imported module | 1 | `28106fe826270fb6cb13353639117846` |
| `1ff98a2d21` | App context ready before URL matching | 3 | `493f2c09ee19b45bbed20874196fd792` |
| `5050a18a00` | Evaluate certificate before key | 2 | `5ab377561d1e1ff9a0b633927d02057e` |
| `53b8f08218` | Preserved context order | 3 | `f2d934a0a80f3c0949ca5cc46badc079` |
| `714b0a467a` | Blueprint self-registration | 4 | `5ab52bb9ff12ef85035c732fb95ef245` |
| `7203feabf7` | IPv6 server name parsing | 1 | `b270c2b35c3455251394dc8c4f970dac` |
| `7b09a0904c` | Response header update | 5 | `33cbf9d9a3d3a6a4b36966270ac9754a` |
| `7ba35c4d4f` | Path objects for static folder | 4 | `5b14aa840d83f56f9aae7c9cfe31b98d` |
| `7bf8366970` | Dictionary return values as JSON | 3 | `8d9f89c379c315c5bdfd6630d12e4ba1` |
| `7c5261407d` | Blueprint name with a dot | 1 | `b1a7a8a12da651143859a0b310e7bbf2` |
| `9409be6e34` | Duplicate blueprint name warning | 1 | `afdf96a7befe4af4d5d9ba018575b11f` |
| `980168d084` | StringIO with send_file | 1 | `01ef0261062843827d22f84a26c58e00` |
| `b724832872` | Backport: Path objects for static folder | 3 | `1f3605d9da0f5b81cab6b4dd7d4fabf2` |
| `d4076cf07c` | Strip trailing static URL slash | 3 | `a0fcfb89a3f3093fb3a8015fe45a25d3` |
| `de8429ffda` | IPv6 session transactions | 1 | `7a5acbd23b3a86b59d925bf307a6effa` |
| `e1cc16f8be` | Port value zero | 4 | `abeee13d7d7863d84ebf4425dd95e89d` |
| `f25b5000fd` | Empty blueprint CLI groups | 4 | `6e3249a20757534675638f911fbfc9bc` |
| `fb54159861` | Secret-key rotation ordering | 2 | `a31ac8cf701eafa8c3ae4824050bea61` |

## Evidence and limits

The E2 run logs, its ledger rows, and its Python environments are not in this
commit. The older committed ledger does not contain the E2 rows.

1. This branch's `src/run.js`, `src/harness.mjs`, and `package.json` define the
   recorded entry point and the checked-in runner. [1]
2. E2 files in commit `5c45b941d36ed0160252611ca7f5ea4e2605b373`, and SHA-256 at the run: `src/run.js`
   `58f4bab36ab680ded3c3f9d153c3997e3016882d737a5a72680ad0ac30293b9a`;
   `src/harness.mjs` `45d93b2bb90de146717b80edd897d60ae9ba15b1380ecda656c1efcd3cfdbdc6`;
   `scripts/run-batch.mjs` `dd1d90d926d0a788e26a46b29d823a035714c150c6bc642e3bf6600dff1aa88f`;
   `scripts/batch-fixture-source.mjs` `47ae6982eb36e49f484e1c9b0c7b49c41ac8e0136d64756bfa03a39723c3d166`.
   The Python fixture-path test requires three locally built environments. [2]
3. The E2 log retained outside this commit has SHA-256
   `c6a905174fd4e7391dfbb7701958ebc76adb81a174d5b116cec4b7b68a09a7d1`.
   The original aborted run ID is `f3ae95f8cfd8c39a4b0096b65071d479`; the
   item rerun ID is `e8877f0360babe2f6a008b62fe5052cb`. A file-read follow-up
   is recorded under run ID `7a5acbd23b3a86b59d925bf307a6effa`. [3]

## Submission evidence still needed

- **OWED — owner:** verify public GitHub repository visibility and address.
- Individual participation and submission status have not been verified here.
- E2 used the Meta Model API. The local event ledger snapshot totals $0.6248 in estimated spend; later usage and the provider total are not verified. See `evidence/event-ledger.md`.
- `evidence/live-calls.jsonl` exports 486 call metadata rows; 83 older rows lack run IDs. `evidence/prompts/` adds **REBUILT**, not recorded, request bodies and usage for 20 E2 runs. No historical request hashes exist to prove those bodies were sent. The remaining calls are not reconstructed; a complete submission-ready prompt/token trace and Meta Usage screenshot remain unverified. [3]
- **OWED — owner:** provide a three-minute demo, verify its link, and identify the event-built features in it.
- **OWED — owner:** verify public repository visibility, demo accessibility, and whether the entire project was built during the event.
- `evidence/git-history.txt` lists reachable commit dates and files; attribution and any work before the recorded history remain unverified.
- `evidence/input-rights.md` inventories known licenses and unknown rights; it is not a legal clearance.

## License

MIT; see `LICENSE`.
