# Releasing

Cutting a release is automatic. Smithery and the Claude directory are not:
both need an account, so those are the two steps a person does by hand.

## The automatic part

Merging release-please's release PR tags the commit, and
[`publish.yml`](../.github/workflows/publish.yml) does the rest from that tag:
a clean install of the package that has to start, then npm, then the official
MCP registry.

The Smithery upload and the directory's scan wait until that workflow is
green; the release-PR check under Claude directory comes before the merge.

**Verify:** the workflow run is green, `npm view colregs-mcp version` shows the
new version, and
`curl -s 'https://registry.modelcontextprotocol.io/v0/servers?search=io.github.mark-brannan/colregs-mcp'`
lists it at that version.

## Smithery

One-time, for the namespace:

```bash
npm install -g smithery
smithery auth login
smithery namespace create <namespace>
```

Namespaces are globally unique and first-come, and the free tier allows three.
The CLI is the unscoped `smithery` package, not `@smithery/cli`; both still
publish a `smithery` binary and only the unscoped one has `mcp publish`.

Then, per release, build the bundle from the release tag. `npm prune` leaves
the tree pruned, so run this from a clean checkout you can discard:

```bash
git checkout vX.Y.Z
npm ci && npm run build && npm prune --omit=dev
npx @anthropic-ai/mcpb pack . colregs-mcp.mcpb
smithery mcp publish colregs-mcp.mcpb -n <namespace>/colregs-mcp
```

**Verify:** `smithery.ai/server/<namespace>/colregs-mcp` resolves and shows the
version just published, not the previous one.

## Claude directory (plugin bundle)

The directory no longer accepts local servers as `.mcpb` desktop extensions
([its own words](https://claude.com/docs/directory/publish)); it takes one as
a plugin bundle, which the portal reads from this repo's default branch
([#58](https://github.com/mark-brannan/colregs-mcp/issues/58)). The bundle is
[`plugin/`](../plugin/). Submit once at
[claude.ai/directory/manage](https://claude.ai/directory/manage) (paid Claude
plan, GitHub connected to the claude.ai organization): repository
`mark-brannan/colregs-mcp`, plugin path `plugin`, branch empty. After that the
directory checks `main` for new commits on a schedule, and on each push once
the GitHub push webhook is set up (**Settings**, **Updates**, **Set up**).

Per release, the `version` in `plugin/.claude-plugin/plugin.json` and the pin
in `plugin/.mcp.json` are bumped by the release PR itself (release-please
config and `release-sync.yml`); check that it shows both, an exact version and
never `@latest`. Before merging it, run
`claude plugin validate ./plugin --profile directory`, which fails on what the
directory would refuse; the portal's own **Validate** checks more.

The portal can read `main` as soon as the release PR merges, before `publish.yml`
has put the new version on npm, so the new version's first scan can fail with a
404 on the pinned `npx` package. Once `publish.yml` is green, open the plugin
under **Submissions** and select **Check for new commits** to scan it again.

Reviewers need the privacy policy to resolve: `plugin/README.md` carries a
**Privacy Policy** section, and a README restructure breaks that silently.
Expect a policy hold, "Runs a pinned npx or uvx package"; a reviewer reads it,
and it is not a rejection.

**Verify:** on the plugin's **Versions** tab, the new version passes the scan
and is published, and the listing shows it.
