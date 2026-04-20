# Project Progress

**Project:** TodoApp (Next.js + Supabase)
**Repository:** github.com/me/todoapp
**Primary developer:** me
**Last updated:** 2026-04-20 15:42
**Last agent:** Claude Code
**Status:** 🚧 In progress

## Current task

Building the real-time sync layer for shared todo lists. Currently wiring Supabase realtime subscriptions into the `useTodoList` hook. The subscription connects and fires events, but optimistic updates are getting overwritten by the server state — need to fix the merge logic.

## Todo list

- [x] Set up Supabase project and RLS policies
- [x] Create `todos` and `list_members` tables
- [x] Basic CRUD for todos
- [x] Basic CRUD for lists
- [x] Share list via email invite
- [~] Real-time subscription on todos table (works, but conflicts with optimistic UI)
- [ ] Presence indicator (who else is viewing the list)
- [ ] Conflict resolution for simultaneous edits
- [ ] Offline queue (IndexedDB + sync on reconnect)
- [ ] Pagination for lists with >100 todos

## Files changed this session

- `src/hooks/useTodoList.ts` — added realtime subscription, partial merge logic
- `src/lib/supabase/realtime.ts` — created helper for channel management
- `src/components/TodoList.tsx` — passed realtime state down from hook
- `src/types/todo.ts` — added `_pendingSync` field for optimistic tracking
- `supabase/migrations/20260420_enable_realtime.sql` — enabled realtime on `todos` table

## Decisions & notes

- **2026-04-18** — Chose Supabase over Firebase for better Postgres features (RLS, triggers). Trade-off: smaller ecosystem.
- **2026-04-19** — Using `uuid v7` for todo IDs so optimistic UI can generate sortable IDs before server roundtrip.
- **2026-04-20** — Decided optimistic updates should win over server state for ~500ms grace period. Server state merges in only if local state hasn't been touched.
- **2026-04-20** — Using Zustand for list state, not React Query, because we need imperative control over merge order.

## Blockers & issues

- **HIGH** — Merge logic in `useTodoList.ts` line 87: when user edits todo A while server pushes update to todo A, user's edit is lost. Need to track pending mutations and exclude them from server merge.
- **LOW** — RLS policy for shared lists currently allows any list member to delete any todo. Should restrict delete to owner + list admin.

## Next up

1. Fix merge conflict in `useTodoList.ts` — implement `pendingMutations: Map<string, number>` tracking local edits with timestamp, exclude from server merge if within 500ms window.
2. Write test for simultaneous edit scenario (2 users editing same todo at same time).
3. Add presence indicator (who is viewing the list right now) — Supabase `presence` channel.

## Environment

- Runtime: Node 20.10, Next.js 15.2, React 19
- Key dependencies: `@supabase/supabase-js@2.x`, `zustand@5`, `zod@3.23`
- Local setup: Supabase CLI running locally on port 54321 (`npx supabase start`)
- Testing: Playwright for E2E, Vitest for unit

## Changelog

| Date | Agent | Commit | Summary |
|---|---|---|---|
| 2026-04-17 | Human | `b1c22a1` | initial: next.js + supabase setup |
| 2026-04-18 | Claude Code | `c9f84e2` | feat: database schema and RLS policies |
| 2026-04-19 | Codex CLI | `7a3dd01` | feat: basic CRUD and list sharing |
| 2026-04-20 | Claude Code | `a3f29c1` | wip(realtime): partial subscription implementation |
