# Input rights inventory

This is an offline inventory, not legal clearance. URLs identify the source or
license text; the checks below use the locally held revisions, not live pages.
The listed upstream licenses do not prove rights in every dependency, prompt,
output, or contribution.

| Input | License or terms | Source and limit |
| --- | --- | --- |
| FLEET-PROOF code and recorded fixture | MIT as stated in this repository's `LICENSE` | `LICENSE`; individual contributor rights not independently verified. |
| Requests source and mined fixtures | Apache 2.0 at the manifest's source revision | https://github.com/psf/requests, revision `3c7baaa05ab4aa49cc819ce3a819d260de19c157`, `LICENSE` SHA-256 `09e8a9bcec8067104652c168685ab0931e7868f9c8284b66f5ae6edae5f1130b`. Individual older mined revisions have not each been checked. |
| Flask source and mined fixtures | Three-clause BSD at the manifest's source revision | https://github.com/pallets/flask, revision `49943b5a94413a530761350f04e896f76e8d620e`, `LICENSE.txt` SHA-256 `489a8e1108509ed98a37bb983e11e0f7e1d31f0bd8f99a79c8448e7ff37d07ea`. Individual older mined revisions have not each been checked. |
| Python runtimes and per-fixture dependencies | Unknown | Local environments are not committed; complete dependency and version license inventory is not established. |
| Node.js and dynamically requested npm dependencies | Unknown | Runtime and dynamic `deps` are not fully inventoried or license-checked. |
| Meta Model API and Muse Ember | Applicable agreement and output terms unknown | Product reference https://developer.meta.com/ai/products/meta-model-api/; no verified terms link or account assent record is available in this inventory. |
| Prompts, model outputs, generated patches, and externally supplied records | Unknown | Rights and permission vary by input; a complete provenance and rights review is owed. |
| E2 traces and ledger | Unknown for publication | The local source records were not reviewed for public release; only selected usage metadata is exported. |

Fixture repository names and source revisions are recorded in
`fixtures/batch-v3/MANIFEST.json`. Flask has 51 and Requests 16 fixture items.
