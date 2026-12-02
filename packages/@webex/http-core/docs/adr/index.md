<!-- sdd-generated-metadata
doc_kind: standing-doc
generated_from: adr-index@0.3.0
generated_by: claude-code
approved_by: pending
updated_at: 2026-12-02T00:00:00Z
validation_status: pass-with-warnings
-->

# Architectural decision records

Numbered, append-only records of structural decisions affecting this repository
and its documentation. Add a concrete ADR (for example, `0042-cache-policy.md`) when a decision
is non-obvious, hard to reverse, or worth explaining to a future contributor.
Do not edit an accepted decision in place when its outcome changes; supersede it
with a new ADR and link both records.

## Index

- [0001 — Fork `xhr` to support fully object-frozen environments](0001-fork-xhr-for-frozen-object-environments.md) (superseded by 0002)
- [0002 — Run browser requests on Axios's XHR adapter and remove the vendored `xhr` fork](0002-axios-xhr-adapter-replaces-xhr-fork.md)
- [0003 — Replace the `request` library with a thin Axios façade](0003-axios-facade-replaces-request.md)

Add new entries as ADRs are accepted. Keep this list in numeric order.

Each ADR should state its context, decision, alternatives, consequences, and
the condition that would cause the team to revisit it. Record the deciders,
any superseded decision, and the constraint future changes must preserve.
