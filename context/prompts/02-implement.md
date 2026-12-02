# Prompt template — IMPLEMENT (step 2 of the SDD loop)

Load in order: `CLAUDE.md` → `context/services/{{SERVICE}}.context.md` → the spec it names → only the BR ids listed for the operations you touch.

Task: make `npm run harness` pass after the spec change {{SPEC_PR}}.
- Put rule logic in `src/domain/` as pure functions; reference the BR id in a comment.
- Handlers orchestrate I/O only; scope customer queries by `req.user.id`.
- Add a harness test whose name contains each new BR id.
- Run `npm run context:sync` and update the hand-written invariants in the context pack.
Report: files changed, BR ids covered, harness output.
