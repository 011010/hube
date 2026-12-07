# Legacy Note Markdown Backfill Design

Date: 2026-12-07
Status: Proposed

## Overview

Notes created before the block editor have an empty `blocks` column and keep
their original Markdown in `content`. The editor already falls back to
`textToBlocks` in `frontend/src/utils/blocks.ts`, so those notes are not blank,
but the Markdown markers render literally (`#`, `**`, fences). The first save
then persists the paragraph-only fallback and loses the formatting for good.

The live instance has one such note: "Welcome to Notes" (185 characters, with a
heading, bold text, a bullet list, and a fenced code block). `MarkdownToBlocks`
already handles all of that syntax because it powers web clipping.

This slice converts every legacy note once, at startup, before the API starts
serving requests.

## Goals

1. Give every note with empty `blocks` and non-empty `content` a valid TipTap
   document at boot.
2. Preserve `content` byte for byte so the Markdown export and the fallback keep
   working.
3. Refresh the note's `[[wikilinks]]` from the converted blocks.
4. Keep the operation idempotent and free of schema changes.
5. Leave notes that already have blocks untouched.

## Non-Goals

- Full CommonMark support. The converter stays scoped to the syntax
  `MarkdownToBlocks` already supports.
- Converting tables, images, setext headings, or HTML. They stay literal.
- Removing the frontend `textToBlocks` fallback. It remains as a safety net for
  a conversion failure or an older client.
- Changing how `content` is derived on save. After the first real save the
  repository continues to store a plain-text mirror of `blocks`, as it does for
  every block-based note.
- Background, periodic, or CLI-driven migration.

## Approaches

1. **Backfill at startup (chosen).** Runs once before `ListenAndServe`, converts
   only notes matching the legacy predicate, and logs the count. Deterministic,
   no read/write side effects on API traffic, and cheap at this data size.
2. **Lazy conversion on `GET /notes/{id}`.** Only touches notes that are opened,
   but turns a read into a write. The editor currently renders the list copy
   rather than the fetched note, so it would also require a frontend change and
   introduces cross-tab races.
3. **Explicit CLI migration.** Auditable and repeatable, but requires a manual
   step after every deployment and leaves the UI broken until someone runs it.

## Design

### Legacy predicate

A note is legacy when its blocks are empty after trimming whitespace and its
content has visible text after the same trim. The candidate query is a cheap
SQL prefilter:

```sql
WHERE instr(blocks, '{') = 0
```

A valid TipTap document always contains an object brace; whitespace-only or
empty blocks do not. The exact predicate is then applied in Go with
`strings.TrimSpace`, because SQLite's one-argument `TRIM` only strips U+0020:

```go
strings.TrimSpace(n.Blocks) == "" && strings.TrimSpace(n.Content) != ""
```

This covers tabs, newlines, carriage returns, and Unicode spaces such as NBSP.
It excludes new empty notes and notes whose content is only whitespace.

### Repository

Add two methods to `note.Repository`:

```go
FindLegacyBlocks(ctx context.Context) ([]Note, error)
BackfillBlocks(ctx context.Context, noteID, blocks string) error
```

- `FindLegacyBlocks` returns id, content, title, and blocks for matching notes.
  It does not load tags or properties; the backfill does not need them.
- `BackfillBlocks` updates only `blocks` and refreshes the note's `note_links`
  rows from the converted blocks, reusing the existing `storeLinks` helper.
  Both writes happen in one transaction, so a link-refresh failure leaves the
  note without blocks and it is retried on the next boot. The UPDATE re-checks
  that the note still has no object brace; if a concurrent save already wrote
  valid blocks, it returns `note.ErrNotLegacy` and leaves the note alone. It
  must not touch `content` or `updated_at`: the user did not edit the note, so
  it should not jump to the top of "recently updated" lists.

`extractLinks` decodes the blocks JSON and walks text nodes instead of scanning
the raw JSON. That decodes HTML-escaped titles (`R\u0026D`) and ignores node
attributes, so backlinks resolve for titles containing `&`, `<`, quotes, or
backslashes.

The update is idempotent: the predicate no longer matches after a successful
write.

### Application

`note.Service` gains:

```go
BackfillLegacyBlocks(ctx context.Context) (int, error)
```

It lists the legacy notes, calls `MarkdownToBlocks(n.Content)` for each, and
calls `BackfillBlocks`. A conversion or write failure is logged with the note
ID and skipped; the batch continues and the note is retried on the next boot.
A failure to list the notes is returned to the caller.

### Startup wiring

`backend/cmd/api/main.go` calls the method right after creating `noteSvc`:

```go
if migrated, err := noteSvc.BackfillLegacyBlocks(ctx); err != nil {
    log.Printf("warn: note blocks backfill: %v", err)
} else if migrated > 0 {
    log.Printf("backfilled blocks for %d legacy notes", migrated)
}
```

It runs synchronously before the router is built. A failure is a warning, not
a fatal error: the API still starts and serves the note through the existing
frontend fallback.

### Converter behavior

`MarkdownToBlocks` already covers the observed note:

| Legacy syntax | Result |
|---|---|
| `# Heading` … `###### Heading` | `heading` with `level` |
| `**bold**`, `*italic*`, `***both***`, `~~strike~~` | text marks |
| `` `code` `` and fenced blocks | `code` mark / `codeBlock` |
| `- item`, `* item`, `1. item` | bullet/ordered lists, nested by indent |
| `> quote`, `---`, links | blockquote, horizontal rule, link mark |

Plain lines inside a paragraph merge with spaces, which is standard Markdown
soft-wrap behavior; no text is discarded. Unsupported syntax stays literal text.

## Testing

- **Repository test:** seed a legacy note and a block-based note; assert
  `FindLegacyBlocks` returns only the legacy one, `BackfillBlocks` changes
  `blocks`, leaves `content` and `updated_at` intact, refreshes `note_links`,
  and a second backfill migrates zero notes.
- **Application test:** use the existing `mockRepo` to assert the service
  converts the seeded content, counts one migration, and does nothing when no
  legacy notes exist.
- **Converter contract test:** run the "Welcome to Notes" fixture through the
  service and assert the stored JSON contains a heading, bold text, a
  bullet list, and a code block.
- **Verification:** `cd backend && go test ./...` and `go vet ./...`.

## Acceptance Criteria

- After a boot with a legacy note, `GET /api/v1/notes/{id}` returns non-empty
  `blocks`.
- "Welcome to Notes" renders a heading, bold text, a bullet list, and a code
  block in the editor, with no literal `#`, `**`, or fences.
- `content` is unchanged immediately after the backfill, so
  `GET /api/v1/notes/{id}/export` still returns the original Markdown.
- A second boot reports zero migrated notes.
- Notes that already have blocks are byte-identical after the backfill.
