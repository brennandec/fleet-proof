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

`evidence/live-calls.jsonl` records **403** rows dated 2026-11-30 and **$0.5102**
estimated cost on those rows. That file is an estimate from token counts, not a
provider bill. The committed `results/spend-ledger.jsonl` does not contain those
rows. The provider total and the usage image are an owner act under Rule facts. [3]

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

The E2 Python environments are not in this commit. The committed
`results/spend-ledger.jsonl` does not contain the E2 live rows. Those rows are
the export counted under Rule facts.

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

## Rule facts

| field | fact |
| --- | --- |
| challenge | A failure record, a bounded patch attempt, and an evidence trace. |
| tool | Muse Ember on the Meta Model API, model `muse-ember-1.0`. |
| where | `src/harness.mjs:39` model, `src/harness.mjs:40` endpoint, `src/harness.mjs:174` `callEmber`. |
| works | 486 live calls in `evidence/live-calls.jsonl`. Ledger estimate $0.6248, not the provider total. |

### One entrant

Solo-only. Each participant applies individually and submits one project. Team entries are outside this submission.

### Muse Ember spend

Build uses Muse Ember through the Meta model. Muse Code stays encouraged and was not required. `src/harness.mjs:39` is the model id and `src/harness.mjs:174` is the call. `evidence/live-calls.jsonl` is 93890 bytes, sha256 `1c3543cd818e489fc45397c3171e3595215525d4ce6c9f418a354e9ebf21124e`: 486 rows, all `muse-ember-1.0`, estimated $0.6248. The 2026-11-30 slice is 403 rows and $0.5102. `src/harness.mjs:46` is CAP_USD 9.0. `src/harness.mjs:47` is STOP_USD 8.0. `src/run.js:48` prints `costUsd` and `cap` only when `--counters` is set. Committed `results/spend-ledger.jsonl` is 206972 bytes, sha256 `fec4857d9ec2b5ae2b153fa36fd10702e82a565ccf47b7d889779191145c90c4`, 1023 lines, sum $0.0000. Those lines are recorded rows, not the 486 calls. The $0.6248 figure is a ledger estimate, not the provider total. The provider figure is the owner's usage screenshot, and that image is not in this commit. `evidence/event-ledger.md` is 1068 bytes, sha256 `429b88aa561315b6a16357d8c0119ae214c51dfac135a70bdb5c379069d76bfe`. It names source sha256 `e2e873baa2b78006c797d106faf2c18da61be7912eed218f05b586b5552447e6`, which is not the committed spend-ledger blob.

### Prompt and token trace

The prompt/token trace showing your Muse Ember usage and amount spent is `evidence/live-calls.jsonl`, 93890 bytes, sha256 `1c3543cd818e489fc45397c3171e3595215525d4ce6c9f418a354e9ebf21124e`, 486 rows. The amount spent on that ledger estimate is $0.6248, not the provider total. Original prompt bodies are absent from that file and from `results/spend-ledger.jsonl`. 332 of the 486 calls have no prompt text. The 154 JSON bodies under `evidence/prompts/` are rebuilt, not original provider requests. `evidence/prompts/README.md` is 1161 bytes, sha256 `3d8f568af2da68a028bdba0e5d89bdedf407b72597e8d03e31dc801e99c28b4b`. 83 rows have no run id.

### Commit range

Window 2026-11-23T14:00:00Z inclusive to 2026-12-03T02:00:00Z exclusive, by committer time, counted at `d1c21042cf9c25c75a4a45a1e8a1e807919f231e`.

| edge | commit | committed |
| --- | --- | --- |
| first | `93d46c664310afe73517f24760fc1ac29c667ebd` | 2026-11-24T06:09:29-08:00 |
| range counted at | `d1c21042cf9c25c75a4a45a1e8a1e807919f231e` | 2026-11-30T15:48:58-08:00 |

Each count is true only for the commit named beside it. 53 at `d1c21042cf9c25c75a4a45a1e8a1e807919f231e`. 54 at `4c2db4e0529675f2585a1ecd11df8f1375145f3a`. 0 of those commits are before 2026-11-23T14:00:00Z. 0 are on or after 2026-12-03T02:00:00Z. The first commit is after that start. A later commit does not change either count.

New work only. This repo does not present an existing project as its own work. evidence/input-rights.md:11 and evidence/input-rights.md:12 distinguish these contributions clearly from the upstream inputs. Requests revision `3c7baaa05ab4aa49cc819ce3a819d260de19c157` and Flask revision `49943b5a94413a530761350f04e896f76e8d620e` are in `evidence/input-rights.md` lines 11 and 12. `evidence/git-history.txt` is 36161 bytes, sha256 `695a83d0299cfdf2432e003a4d12cb9fb05ae825357c0bf9e76938440468f5bf`, an older snapshot through `3dce348` that also lists nothing before the window.

### 3-minute demo

Demo requirements: this section does highlight only the specific features, code, and functionality built during the hackathon. Judges are able to identify what was created from src/harness.mjs:174, src/harness.mjs:77, src/harness.mjs:431, src/run.js:552, src/run.js:635, and src/prompts.mjs:1.

No video file is tracked in this commit, and no path for that file is deposited here. The film is a separate seat plate. Upstream Requests and Flask stay outside the calls named above (`evidence/input-rights.md:11` and `evidence/input-rights.md:12`).

### Rights

`LICENSE` is 1079 bytes, sha256 `b60da1ec9b2eafff3d41f890a107543b87bc2f5d322a6ca8cd2a1e7c6ed0fb48`. No NOTICE path is tracked. `evidence/input-rights.md` is 9344 bytes, sha256 `e9b14a538a28e8f81f47fc8d9d6a5e9da01b96e91dbfb4eef739166c9be844fb`. Code: FLEET-PROOF code is MIT, shown by `LICENSE` and `evidence/input-rights.md:10`. Data: the recorded fixture is on that same MIT row. Bundled third-party items: Requests mined fixtures are Apache 2.0 (`evidence/input-rights.md:11`); Flask mined fixtures are three-clause BSD (`evidence/input-rights.md:12`). No image, font, or video file is tracked, and that inventory has no asset license row. The owner confirms the prompts were built from those fixtures by project code written under their direction, outputs came from their Meta Model API account, and generated patches are held in this repository (`evidence/input-rights.md:15-16`). Licenses: MIT, Apache 2.0, BSD-3-Clause (`evidence/input-rights.md:10-12`). The owner attests setup terms agreement and 486 calls, USD 0.00 spend on their Meta account against the contest's USD 10 limit (`evidence/input-rights.md:15`). The owner attests public open-source test inputs; both ledgers have 0 email, key and home-path pattern matches (`evidence/input-rights.md:16-17`).

### Project description

Project description. FLEET-PROOF is a runner that reads one JSON failure record, attempts a bounded patch, and writes an evidence trace, for a person who has a failing record and needs the attempt to stop before an unbounded retry spends the cap.


### Owner acts pending

Owner acts pending: the public repository, the usage screenshot, and the submission form. Public repository: placeholder `OWNER-ACT-PUBLIC-REPO-URL`. The public GitHub repository is not in this commit. Usage screenshot: placeholder `OWNER-ACT-USAGE-SCREENSHOT`. The usage screenshot on the Meta Model API Usage page, dates Nov 23 - Dec 2, filter to Muse Ember, showing total tokens and spend, is not in this commit. The submission form is not in this commit. No tracked path is a form file.

## License

MIT; see `LICENSE`.
