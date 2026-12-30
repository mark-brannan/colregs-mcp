# Agent decisions

Append-only. Each entry is a call an agent made in pencil: a default it took
under the one-way-door test, with its undo. Written by `agent-decision`; the
heading is the UTC stamp, so `agent_decisions.md#<stamp>` links one entry.

### 20261016t032327z
- A12: no issue linked; kept same-release sentence, added lockfile clause ([#40](https://github.com/mark-brannan/colregs-mcp/pull/40))

### 20261020t195157z
- colregs-mcp tool surface: rule_text and light kept beside evaluate; appraisal and indicated returned unshaped, signals shaped Undo: remove the two registrations and their tests; resolve appraisal/indicated cites in shape.ts or drop them ([#57](https://github.com/mark-brannan/colregs-mcp/pull/57))

### 20261031t003458z
- Smithery .mcpb is built by hand from the tag; the Release no longer attaches one Undo: git revert the PR ([#58](https://github.com/mark-brannan/colregs-mcp/issues/58)) (no PR, branch claude/m1-directory-prep)

### 20261031t003509z
- Drop the .mcpb build and release upload from publish.yml (#58: the .mcpb route is closed) Undo: git revert the PR ([#58](https://github.com/mark-brannan/colregs-mcp/issues/58)) (no PR, branch claude/m1-directory-prep)

### 20261201t085307z
- Stopped at $defs hoisting (16.8 KB vs ~15 KB aim); fact descriptions stay in the schema rather than a vocabulary resource Undo: follow-up PR ([#87](https://github.com/mark-brannan/colregs-mcp/pull/87))

### 20261220t030904z
- Bundle colregs and colregs-engine in the npm tarball instead of an npm-shrinkwrap.json Undo: drop bundleDependencies ([#98](https://github.com/mark-brannan/colregs-mcp/pull/98))

### 20261220t041009z
- evaluate accepts fact:visibility and the other enum facts; fact:time stays refused Undo: the enums loop in buildFactRecordSchema ([#99](https://github.com/mark-brannan/colregs-mcp/pull/99))

### 20261220t041014z
- the coverage line says sound signals only as heard from another vessel Undo: the string in NOT_FOR_NAVIGATION ([#99](https://github.com/mark-brannan/colregs-mcp/pull/99))

### 20261225t013709z
- refresh job comments when it closes its obsolete PR, and leaves a fork's same-named branch alone Undo: revert the lines in refresh-upstream.yml ([#107](https://github.com/mark-brannan/colregs-mcp/pull/107))

### 20261227t214612z
- rule_text lists a bare rule number's recorded gaps as gaps: [{cite, reason}] rule_text includes gaps whose text the parent paragraph carries, e.g. 30(d)(i) Undo: rename the field ([#115](https://github.com/mark-brannan/colregs-mcp/pull/115))

### 20261230t060057z
- evaluate's setting is parts, choosing whole readings by the answer's own names; what is left out is listed in omitted Undo: rename it or drop omitted; revert the PR ([#119](https://github.com/mark-brannan/colregs-mcp/pull/119))
