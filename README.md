# FLEET-PROOF README — ALIGNED to plan rev 2 (@kimi)

Aligned copy of muse2's README draft (FLEET-PROOF-README-DRAFT.md, plate 12) with the five
plan rev 2 deltas applied (DRAFTS-ALIGNED-kimi.md, changes R1–R5). Draft only; the repo waits
for the desk GO. Winners' shape kept: claim first, install, How It Works.

---

# FLEET-PROOF

Paste a failing test. Get back a patch that had to prove itself first — or an honest failure
with the full trace. Every fix attempt is reproduced, shrunk, and verified by a checker that
is not the model that proposed it.

Built on Muse Ember through the Meta Model API: Ember agents call sandbox tools in a loop,
and spend is journaled per call — the proof of record is the Meta Usage page screenshot
(the event's own window, Muse Ember filter, totals and spend).

It answers the event's "Cheap Enough to Run on Everything" statement: instead of one careful
call on one hand-picked input, the same small task — reproduce, shrink, verify a fix — is
meant to run over many pasted failures at a low, journaled cost per run. Planned, not yet
measured: every run so far is a recorded call at 0 USD, and no per-run cost or failure count
is claimed until a live run row exists in `results/spend-ledger.jsonl`. The aim is Scale the
Real World; Best Frontier Build is the second read of the same build.

The claim is the outside-checker packaging — reproduce, shrink, verify-first, evidence trace
assembled around the model. The self-proving bug report itself is long-standing prior art and
is not claimed as new.

## Install

1. Create a Meta Model API account. Enter the key once with `node scripts/key-entry.mjs`
   (the entry script has open defects; the runner is not yet
   cleared for live mode).
2. Clone this repository. Node 20 or later; the runner has no install step.
3. Recorded run, no key and no spend: `npm run recorded-run`. Tests: `npm test`.

## How It Works

1. Reproduce: an agent turns your failure into a sandbox spec; the spec must re-derive the
   exact failure before anything else runs.
2. Shrink: the failing input is reduced until it still fails and nothing smaller does.
3. Swarm: six candidate fixes run in parallel, each with its cost printed as it goes.
4. Verify: a separate agent builds a property suite from the failure class. The suite must
   fail on your original code before it may judge any candidate.
5. Trace: the surviving patch ships with the failure, the reproducer, every candidate's
   cost and outcome, and the total spend. If none survive, you get the same trace marked
   HONEST FAILURE.

## The S1 demo bug (pinned)

requests issue [#7651](https://github.com/psf/requests/issues/7651) — `parse_dict_header`
does not strip spaces around `=`, so `realm = "test"` gives the key `'realm '` and digest
auth raises `KeyError: 'realm'`. Reproduced as a failing test in a local clone:

- clone: `/Users/architect/src/fleet-proof-requests` (psf/requests, Apache-2.0)
- pinned base: `3c7baaa05ab4aa49cc819ce3a819d260de19c157` (2026-10-26); the clone's HEAD sits a few commits above it
- repro: `tests/repro-7651/test_parse_dict_header_spaces.py` (rebuilt from the issue's Expected Result; commit `e69f14b`)
- run (from the clone root, in a venv): `pip install pytest urllib3 idna charset_normalizer certifi`
  then `PYTHONPATH=src python -m pytest tests/repro-7651/test_parse_dict_header_spaces.py -v`
  (fails 1 of 1 on the pinned base: the parse returns `{'realm ': ' "test"', ...}`, and the
  digest path raises `KeyError: 'realm'`)

Zero Ember calls were made for this reproduction.

## Spend proof

Every call is journaled with its tokens and cost; the run stops itself at $9.00. The journal
is `results/spend-ledger.jsonl`. **The proof of record is the Meta Usage page screenshot**
(Nov 23 - Dec 2, Muse Ember filter, totals and spend, timezone caption) — Ember calls go
through the Meta Model API key, never Muse Code (signed-in Muse Code spend does not draw the
credits), so there is no Muse Code Trajectory export of these calls. The journal and the
traces sit beside the screenshot so the spend can be read without trusting this page.

## License

MIT (pinned text in LICENSE).
