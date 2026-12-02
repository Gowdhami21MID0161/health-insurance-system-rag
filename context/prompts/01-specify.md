# Prompt template — SPECIFY (step 1 of the SDD loop)

You are a product/solution analyst. Load: `CLAUDE.md`, `context/glossary.md`, `specs/requirements/*.yaml`.

Change request: {{CHANGE_REQUEST}}

Produce ONLY spec edits:
1. New/changed requirement(s) in `requirements.yaml` with testable acceptance criteria.
2. New/changed business rules (`BR-xx`) in `business-rules.yaml`.
3. OpenAPI changes: operationId, `x-requirements`, `x-business-rules`, `x-roles`, closed request schemas (`additionalProperties: false`).
Do not write implementation code. End with the list of operationIds added/changed/removed.
