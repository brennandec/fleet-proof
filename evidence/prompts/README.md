# REBUILT E2 request bodies

Twenty files cover the 18 survivor runs and the abort/rerun pair. Their 154
request bodies are **REBUILT**, not recorded provider requests. Each row has
the SHA-256 of its serialized body and the original ledger's token and
estimated cost values. Run ID and task connect the rows to
`../live-calls.jsonl`.

The original live ledger has no request hashes or prompt text. A recorded-mode
replay matches 154 rebuilt body hashes, but cannot prove those bytes were sent
historically. Other event calls are not included. Provider totals, the usage
screenshot and submission acceptance remain unverified.

`scripts/rebuild-e2-prompts.mjs` takes the E2 trace directory, Flask history
clone and original ledger as arguments. It uses the committed fixtures,
trace input and shrink state, parent source bytes, and the served-file record;
no provider call is made. `src/run.js --recorded-request-hashes <file>` checks
the reconstructed bodies in recorded mode with an isolated ledger. The
historical E2 launcher made temporary copies that are no longer present, so
the source reconstruction assumes those files were not changed after checkout.
