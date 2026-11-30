# Event ledger snapshot

Window: 2026-11-23T14:00:00Z inclusive to 2026-12-03T02:00:00Z exclusive (frozen event schedule). Snapshot through 2026-11-30T19:42:14.968Z. The event end is in the future relative to this snapshot; later usage is not included.

Source ledger SHA-256: e2e873baa2b78006c797d106faf2c18da61be7912eed218f05b586b5552447e6. Ledger lines 1-3907, 3907 rows. 51 run headers; 486 observed live-call rows; 3370 recorded zero-cost rows. All 486 live calls sum to $0.6248; all numeric cost rows sum to $0.6248. Amounts are ledger estimates, not provider-billed totals.

The 486 rows in live-calls.jsonl have only ledger line, runId, task, model, token counts, cost and timestamp. 83 legacy live-call rows have no runId in the source and remain null. They are identified as legacy live calls because recorded is absent and ok, tokens and cost are present; they were not invented. No keys, local paths, or prompt text are exported. The original ledger holds token/cost metadata, not the full request prompts, so a submission-ready prompt trace remains owed.
