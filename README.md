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
and spend is journaled per call and exported as Muse Code Trajectory JSON.

It answers the event's "Cheap Enough to Run on Everything" statement: instead of one careful
call on one hand-picked input, the same small task — reproduce, shrink, verify a fix — runs
over thousands of pasted failures, at cents per run. The aim is Scale the Real World; Best
Frontier Build is the second read of the same build.

The claim is the outside-checker packaging — reproduce, shrink, verify-first, evidence trace
assembled around the model. The self-proving bug report itself is long-standing prior art and
is not claimed as new.

## Install

1. Create a Meta Model API account and add your key (the event credits cover the runs below).
2. Clone this repository and install the runner (single command, printed in the repo).
3. Paste a failing test or crash trace and run.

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
keeps spaces inside quoted values, breaking digest auth. Reproduced as a failing test in a
local clone:

- clone: `/Users/architect/src/fleet-proof-requests` (psf/requests, Apache-2.0)
- clone HEAD: `3c7baaa05ab4aa49cc819ce3a819d260de19c157` (2026-10-26)
- repro commit: `083b6b0` — `tests/repro-7651/test_parse_dict_header_spaces.py`
- run (from the clone root, in a venv with requests installed):
  `pip install pytest` then `python -m pytest tests/repro-7651/test_parse_dict_header_spaces.py -v`
  (fails 1 of 1 on the pinned HEAD: `' example.org '` returned with its spaces)

Zero Ember calls were made for this reproduction.

## Spend proof

Every call is journaled with its tokens and cost; the run stops itself at $9.00. **The Muse
Code Trajectory JSON (`muse export` / `/export`) is the proof of record** — the ledger rows
map onto its fields — and the usage screenshot (Nov 23 - Dec 2, Ember filter) is the
fallback, so the spend can be read without trusting this page.

## License

MIT (pinned text in LICENSE).
