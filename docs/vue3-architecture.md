# Synth Gallery v3 — Vue 3 Rewrite Architecture

*Author: Mistress-Lukutar · Date: 2026-12-24 · Version: v1.0.0*

## 1. Goals & constraints

- Replace the Jinja2 + vanilla-JS-IIFE frontend with a **Vue 3 SPA**, keeping the
  FastAPI backend (domain services, repositories, encryption, storage stay).
- **Design must not change**: same layout, same dark theme, same interactions.
  Only micro-tweaks allowed where they help (radius, font color, etc.).
- Concept stays identical: encrypted personal media vault, hardware-key login,
  folders/albums/tags/notes, AI chat with tool approvals.
- This is the **next major version**: legacy code, dead endpoints and the old
  migration chain may be dropped; a fresh Alembic baseline replaces them at the end.
- Reference project `C:\_Source\_Python\digital-mechanic` supplies proven patterns;
  we take a curated subset and improve where Synth's scale demands it.

## 2. Stack decisions

| Area | Decision | Source / rationale |
|------|----------|--------------------|
| Framework | Vue 3.5 + `<script setup>` SFCs | reference project |
| Build | Vite 6, TypeScript strict, `vue-tsc --noEmit` gate in `build` | reference (keep their type-check gate) |
| Routing | **Vue Router 4** with real URLs | improvement over reference's hand-rolled page ref — Synth has deep links (`folder_id`, `photo_id`, `view=tags`, `q`) and history requirements |
| State | **Pinia** stores | improvement over reference's module-singleton composables — Synth has 10+ state domains (auth, folder tree, gallery, selection, tags, AI chat, settings) |
| HTTP | hand-rolled fetch wrapper (no axios) | reference `api.ts`, extended with CSRF header + cookie credentials |
| SSE | POST-based `fetch` reader + frame parser | reference `useSseChat` pattern; port the Jest-proven `parseSSEFrames`/`applyChatEvent` logic |
| Markdown | `marked` + `DOMPurify` + KaTeX + highlight.js in `lib/markdown.ts` | replaces vendored scripts + `md-render.js` (SynthMD); npm deps instead of `app/static/vendor` |
| Editor | EasyMDE → keep as npm dep for md editing (notes, descriptions, tag docs) | same widget, packaged properly |
| Tests | **Vitest** (port of the 23 Jest suites) + pytest unchanged | improvement: reference has no frontend tests; Synth's behavior contracts must survive |
| Serving | Vite builds to `app/static/dist`; FastAPI mounts assets + SPA catch-all | reference `spa_fallback` with API-404 guard + traversal check |
| Subpath | `SYNTH_BASE_URL` + Vite `base: './'` + `import.meta.env.BASE_URL` | reference pattern; Start.bat keeps working |
| Dev loop | `vite` dev server :5173 proxying API prefixes to uvicorn :8008 | reference `dev.sh` idea, Windows-friendly |
| Rejected | no-router/no-pinia (too small for Synth), hand-rolled i18n (not needed), vendored browser scripts | — |

Security model is **unchanged**: cookie session (`__Host-synth_session`, HttpOnly),
double-submit CSRF (`X-CSRF-Token` from the JS-readable `synth_csrf` cookie),
server-side DEK (never exposed to the client), WebAuthn flows ported as-is.

## 3. Repository layout

Migration happens **incrementally on `feat/vue3-rewrite`**; the old stack keeps
working until the final stage flips serving to the SPA.

```
Synth-Gallery/
├── app/                          # FastAPI backend (package path kept during migration)
│   ├── routes/                   # API routers; page-rendering routes removed at the end
│   ├── application/              # services — untouched
│   ├── infrastructure/           # repositories, storage, llm, encryption — untouched
│   ├── static/
│   │   ├── dist/                 # ← Vite build output (gitignored)
│   │   ├── js/ style.css/ vendor/ templates/   # legacy frontend, deleted in final stage
│   └── main.py                   # + SPA mount & catch-all (final stage)
├── web/                          # ← NEW Vue 3 SPA
│   ├── package.json  vite.config.ts  tsconfig.json  index.html
│   ├── src/
│   │   ├── main.ts  App.vue
│   │   ├── router/index.ts
│   │   ├── api/                  # client.ts, sse.ts, types.ts, endpoints/*.ts
│   │   ├── stores/               # Pinia: auth, folders, gallery, tags, aichat, settings, ui
│   │   ├── composables/          # useSseChat, useMasonry, useHotkeys, useOverlayStack, useSwipe
│   │   ├── lib/                  # markdown.ts, tagLinks.ts, tagGrammar.ts, agentIcons.ts, ids.ts
│   │   ├── components/           # layout/ gallery/ lightbox/ tags/ uploads/ ai-chat/ common/
│   │   ├── views/                # LoginView, GalleryView, TagsView, SettingsView, Admin*, ResetPassword
│   │   └── styles/               # tokens.css, base.css (shared), per-component scoped styles
│   └── tests/                    # Vitest suites (ported from tests/js)
├── tests/                        # pytest backend suite (kept; conftest unchanged)
├── docs/vue3-architecture.md     # this file
└── AGENTS.md                     # updated in the final stage
```

## 4. Frontend architecture

### 4.1 Router map (deep links preserved)

| Route | View | Notes |
|-------|------|-------|
| `/login` | LoginView | password + recovery-key modal + WebAuthn button |
| `/reset-password` | ResetPasswordView | token validation state |
| `/` | GalleryView | query state: `folder_id`, `photo_id`, `album_id`, `q`, `sort` |
| `/?view=tags[&tag=]` | TagsView | same SPA view as before (hidden-container → route) |
| `/settings` | SettingsView | account/profile/security/recovery/WebAuthn/AI/memory/agents |
| `/admin/users`, `/admin/backups`, `/admin/maintenance` | Admin views | `requiresAdmin` guard |

Auth guard: unauthenticated → `/login?next=`; admin guard for `/admin/*`.
A `restoring` splash ref (reference pattern) prevents a login flash while
`GET /api/auth/me` resolves on hard reload.

### 4.2 Pinia stores (reused state objects)

| Store | Holds | Replaces |
|-------|-------|----------|
| `useAuthStore` | user, `has_dek`, `is_admin`, login/logout/restore | login.js + window globals |
| `useFoldersStore` | folder tree, collapsed set, sort mode, default folder | sidebar.js, navigation.js state |
| `useGalleryStore` | current folder content, subfolders, search results, selection (items+albums weighted), sort | navigation/gallery-selection/gallery-search state |
| `useLightboxStore` | open item, nav order, zoom/pan, album context | gallery-lightbox module state |
| `useTagsStore` | tag dictionary, categories, selected tag, suggestions, recentTags (localStorage) | tags-page.js + gallery-tags.js state |
| `useAiChatStore` | conversations, agent groups, messages (parts model), streaming, pending approvals, attached selection, reasoning effort | ai-chat.js module state (largest port) |
| `useUiStore` | toast queue, overlay/modal stack, sidebar open, AI panel open | toast.js + BackButtonManager |

### 4.3 API layer (`web/src/api/`)

- `client.ts` — single fetch wrapper: `apiUrl()` from `import.meta.env.BASE_URL`,
  `credentials: 'include'`, CSRF header on mutations (read from cookie),
  typed `ApiError` with FastAPI `detail` formatter (incl. 422 arrays).
- `sse.ts` — `streamSse(path, body, handlers)`: POST fetch + reader, buffer-split
  frame parser (`parseSSEFrames`), `AbortController` support.
- `endpoints/` — one module per domain (`auth`, `folders`, `items`, `albums`,
  `tags`, `files`, `uploads`, `aiChat`, `aiSettings`, `admin`, `webauthn`),
  typed one-liner functions; `types.ts` mirrors server DTOs (snake_case kept).
- `fileAccess.ts` — thumbnail/preview URL builders + 5-min metadata cache
  (replaces `file-access-service.js`; the dead `/preview` route is dropped).

### 4.4 Composables & lib (reused behavior objects)

- `lib/backStack.ts` + `composables/useBackStack.ts` — LIFO overlay stack over
  the browser history: Escape and the mobile back button close the topmost
  modal/panel/lightbox/drawer (replaces `BackButtonManager`; used by the
  lightbox, its details panel, the album editor, the modals, the sidebar
  drawer and the AI panel + chat-list drawer). Cooperates with Vue Router
  instead of fighting it: the marker is merged over the router's
  `history.state`, `listenForPopstate()` is attached before `createRouter()`,
  router-pushed entries are tagged in `afterEach`, and the back guard bounces
  off the app's first entry. Contract in `tests/back-stack.test.ts`; the
  full write-up is in AGENTS.md ("Back stack").
- `useSseChat` — chat streaming composable on top of `sse.ts` (port of
  `streamChat` + resume-polling idea from the reference).
- `useMasonry` — column distribution (MIN_COLUMN_WIDTH 280), shortest-column
  placement, resize debounce (port of gallery-masonry.js).
- `useHotkeys` — port of hotkeys.js (`Shift+D` lightbox download, etc.).
- `useSwipe` + `lib/swipe.ts` — touch gestures (sidebar drawer, chat list,
  lightbox): passive touch listeners, the gesture classified on lift by the
  pure `classifySwipe` (`tests/swipe.test.ts`).
- `lib/markdown.ts` — SynthMD successor: normalize → marked → DOMPurify →
  KaTeX placeholders → hljs/copy buttons; `lib/tagLinks.ts` (`[[tag]]`);
  `lib/tagGrammar.ts` (name regex shared with backend rules);
  `lib/agentIcons.ts` (icon/color presets, must stay in sync with
  `ai_agent_service.py` — add a pytest guard like the existing one).

### 4.5 Component tree (design-preserving ports)

```
App.vue
├── LoginView / ResetPasswordView
├── GalleryView
│   ├── layout/AppSidebar (folder tree, AI/Tags toggles, user block)
│   ├── gallery/FolderHeader (actions, sort menu, search, selection menu)
│   ├── gallery/GalleryGrid → MasonryColumn → GalleryItemCard (media/album/note)
│   ├── Lightbox (media view, note reader, zoom/pan, album bars)
│   ├── panels/ItemDetailsPanel (metadata, tag token input, png-text, related)
│   ├── panels/AlbumEditorPanel
│   └── modals/ UploadModal, DownloadModal, FolderModal, ShareModal,
│       AlbumModal, BulkTagsModal, PngTextModal, AddPhotosModal, FolderPicker
├── TagsView (list + detail panel + admin modals)
├── SettingsView (sections: profile, security, recovery, webauthn, AI, memory, agents)
├── AdminUsersView / AdminBackupsView / AdminMaintenanceView
└── AiChatPanel
    ├── ConversationList (agent groups, collapsible)
    ├── MessageList → MessageBubble → parts (text/reasoning/context/tool/error)
    ├── ToolCard / VisionCard / ToolConfirmCard
    ├── Composer (textarea, attach chip, reasoning chip, send/stop)
    └── AgentMenu / ModelBadge
```

Class names and DOM structure are kept identical to the legacy markup, and the
legacy `style.css` is carried over verbatim as the global `styles/app.css`
(sections stay commented; cleanup/scoping can happen incrementally later) —
this guarantees pixel-identical design without re-splitting 7.5k lines of CSS.
Component-specific additions live in `<style scoped>` blocks. Vendor CSS
(EasyMDE, hljs github-dark, KaTeX, Font Awesome) becomes npm imports.

## 5. Backend changes (minimal, incremental)

1. **JSON auth endpoints** (stage 2): `GET /api/auth/me` (user info + has_dek),
   `POST /api/auth/login` (JSON variant of the form login, same DEK logic),
   `POST /api/auth/logout`. Page routes `GET /login` etc. stay until the final stage.
2. **SPA serving** (final stage): mount `/static/dist/assets`, catch-all
   `spa_fallback` (API-prefix 404 guard, traversal check via `is_relative_to`),
   inject nothing into index.html (CSRF comes from the cookie).
3. **Legacy purge** (final stage): delete `app/templates/`, `app/static/js/`,
   `app/static/style.css`, `app/static/vendor/`, page-rendering routes,
   squashed Alembic baseline; update AGENTS.md.
4. Services/repositories/encryption/storage/AI layer: **untouched** (already
   cleanly separated; this is the reuse foundation).

## 6. Test strategy

- **Vitest**: port all 23 Jest suites 1:1 (SSE frames, chat state/reasoning/
  grouping/confirm/attachments, masonry math, tag grammar/links, notes helpers,
  selection weights, upload JXL options) — they are the behavior contracts.
- **pytest**: unchanged; new integration tests for the JSON auth endpoints and
  SPA fallback; existing suite must stay green through the migration.
- **E2E** (optional, later): Playwright under a subpath (reference pattern).

## 7. Progress (feat/vue3-rewrite)

Done: scheme (0), scaffold (1), JSON auth + login/reset views (2),
gallery shell — sidebar/tree/header/masonry/search/selection (3a/3b),
lightbox media view (4a), item details panel + tag editing (4b),
upload + download modals (5, partial: no JXL sliders, no cancel-cleanup),
albums + notes (6: album lightbox view with bars/editor/cover/add-photos,
create-album modal; note reader with markdown/KaTeX/hljs, EasyMDE editor,
cover picker; SynthMD ported to `lib/markdown.ts` + vitest),
tags view (7: category list + search + load-more, detail panel with
markdown description/EasyMDE/wiki-links/implications/related, admin modals
for categories/new-tag/remap, toast stack ported to ui store + ToastStack),
settings + admin (8: SettingsView with account/profile/password/recovery/
WebAuthn + AI providers/models/memory/agents sections; admin users/backups/
maintenance views; backend gained GET /api/admin/users and backup_path in
the backups list response),
AI chat (9: logic layer — chatEvents reducer/streamChat, aiChat store,
endpoints, 7 ported Vitest suites; UI — AiChatPanel + conversation list,
message parts, approval cards, composer, agent menu),
SPA serving + purge (10: spa_fallback catch-all with base injection,
legacy templates/static-js/vendor/tests-js deleted, page routes removed,
AuthMiddleware no longer HTML-redirects, tests migrated to the JSON API).
Alembic squash was deliberately NOT done: the schema is raw sqlite3 DDL
across 15 linear revisions (no ORM metadata to autogenerate against), so a
hand-written baseline would risk drift; the chain stays as the history.
Regression checklist for manual testing: `.agents/regression-checklist.md`.
Live-verified in a browser against a temp instance (login, folder tree,
grid, search, selection, lightbox zoom/nav, details edit/save, tag add,
album open/nav/editor/cover/add, note render/edit/save/cover, tags view,
settings sections, admin views) and — after the purge — the **built SPA
served by FastAPI** on :8099 (login guard, gallery, AI chat panel open).

SPA serving landed ahead of the purge: `app/main.py` catch-all serves the
built `static/dist/index.html` for client-side routes (API-prefix 404 guard,
absolute asset rewrite, `__SYNTH_BASE_URL__` injection); `client.ts` API_BASE
now reads the injected runtime base. Legacy page routes still win until the
purge.

Next: stage 9 (AI chat),
10 (legacy purge, Alembic squash, AGENTS.md).
Dev loop: `uvicorn app.main:app --port 8008` + `cd web && npm run dev`
(proxy target overridable via `SYNTH_API_TARGET`). Note: folder/album/item
ids are TEXT UUIDs; item tags endpoint returns `explicit_tags`.

## 8. Migration stages (one commit each)

| # | Stage |
|---|-------|
| 0 | This scheme |
| 1 | Scaffold `web/` (tooling, tokens/base CSS, api client, router, stores skeleton) |
| 2 | Auth: JSON endpoints + auth store + LoginView + splash guard |
| 3 | Gallery shell: sidebar tree, folder content, masonry grid, selection, sort |
| 4 | Lightbox + item details panel + tag editing |
| 5 | Uploads + batch download |
| 6 | Albums + notes reader/editor |
| 7 | Tags view |
| 8 | Settings + admin views |
| 9 | AI chat panel (SSE, approvals, agents, versions) |
| 10 | Backend SPA serving, legacy purge, Alembic squash, AGENTS.md |