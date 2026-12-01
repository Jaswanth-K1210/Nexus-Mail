# Nexus Mail: agent brief

## 1. What Nexus Mail is

Nexus Mail is a free, open-source (MIT) AI email assistant for Gmail and Google Calendar. Users bring their own AI key. It reads a user's inbox and:

- sorts every email into categories that fit the user's role (student, founder, working professional, and others),
- gives each email a priority score from 0 to 100 and a one-line summary,
- pulls out tasks ("action items") and flags risky mail such as phishing,
- spots meeting invitations, checks them against Google Calendar, and accepts or declines in one click,
- drafts replies in the user's own writing style. A draft is never sent until the user presses Send. Auto-reply is opt-in only.

**Final goal:** a polished, trustworthy open-source assistant that cuts the time and mental load of email, while the user stays in control of everything that leaves their account.

**Product objectives, in priority order**

1. **Trust and safety first.** Nexus never changes the user's Gmail or sends mail unless the user did something that clearly asks for it.
2. **Triage:** role-aware categories and an honest priority signal.
3. **Less to think about:** summaries, extracted tasks, and a "needs reply" list.
4. **Meetings:** detect requests, check availability, accept or decline.
5. **Replies in the user's voice,** with a human approving every send.
6. **Privacy:** Google tokens encrypted at rest, stored mail deleted after 30 days (TTL), no tracking, no third-party font or analytics calls.
7. **Explainable:** every agent decision is traced (the `execution_traces` and `agent_decisions` collections).
8. **Future work, not in scope now:** a phone home-screen widget, replacing Groq/OpenRouter calls with self-trained models, and a RAG feature.

## 2. Repository layout

```
backend/                     FastAPI app (Python 3.11+)
  app/main.py                app factory, CORS, routers (all under /api), global exception handler
  app/worker.py              APScheduler: sync all users every 15 minutes
  app/core/                  config.py (pydantic-settings), database.py (Motor + indexes + TTL),
                             security.py (JWT, Fernet token encryption), redis_client.py (locks),
                             rate_limit.py (slowapi)
  app/routes/                one router per feature (see section 4)
  app/services/              business logic: gmail, auth, drafts, meetings, reply tracker, rules engine,
                             analytics, tone learning, unsubscribe, cold email, SSE, sender intelligence
  app/ai_worker/pipeline.py  per-email processing: orchestrator path, with a fallback to the legacy path
  app/ai_worker/tasks/       legacy single-purpose LLM tasks (classify, summarise, extract_actions,
                             meeting_intelligence, risk_detect, reply_draft)
  app/ai_worker/ai_provider.py  provider router with a circuit breaker (groq / openai-compatible / ollama)
  app/ai_worker/role_categories.py  ROLE_DEFINITIONS + get_role_categories(role_key)
  app/orchestrator/graph.py  multi-agent graph: triage, then meeting / action / security / response / memory
  app/agents/                one file per agent + base.py, state.py, registry.py
  app/memory/store.py        per-sender agent memory
  app/telemetry/tracer.py    span tracing into execution_traces
  app/tools/                 tool wrappers the agents can call
  tests/                     pytest (pytest.ini puts backend/ on the path)
frontend/                    React 19 + TypeScript 5.9 + Vite 7 + Tailwind 3.4
  src/api.ts                 axios instance, JWT header, 401 refresh queue, syncAndProcess()
  src/App.tsx                routes: / (Landing), /login, /auth/callback, /onboarding, /dashboard,
                             /profile, /privacy, /terms
  src/pages/                 Landing, Login, AuthCallback, Onboarding, Dashboard, UserProfile, Legal
  src/components/            SplitInbox, MailThreadCard, panel/EmailDetailModal, MeetingAlerts,
                             UpcomingMeetings, MailSpecialistTimeline, AnalyticsDashboard, AutoReplyLog,
                             CommandPalette, UserDropdown, ErrorBoundary, GhostCursor (three.js)
  src/config/roleCategories.ts  role → inbox lanes (label, dot colour, categories)
  src/hooks/useKeyboardShortcut.ts
  src/utils/sanitize.ts      DOMPurify wrapper
  tests: Vitest + Testing Library + vitest-axe (a11y)
docs/                        ROADMAP, DEPLOYMENT, competitor analyses
.github/workflows/           backend.yml (pytest), frontend.yml (lint, tsc, vitest, build)
docker-compose*.yml, render.yaml, k8s/
```

## 3. Data model (MongoDB, database from `MONGODB_DATABASE`)

| Collection | Key fields and notes |
|---|---|
| `users` | email (unique), google_id (unique), name, role/context, consent |
| `google_tokens` | user_id (unique); access_token and refresh_token are **Fernet-encrypted**; token_expiry (naive UTC); token_scopes |
| `emails` | unique (user_id, gmail_id); thread_id, sender_name, sender_email, subject, snippet, body_text, body_html, received_at (**30-day TTL index**), is_read, is_processed, category, priority_score, suggested_action (`ACTION REQUIRED` / `REVIEW ONLY` / `LOW RELEVANCE` / `AUTO-ARCHIVE`), **ai_summary** (not `summary`), action_items[], risk_flags[], is_meeting_invitation, replied |
| `email_drafts` | user_id, email_id, thread_id, recipient_email, subject, draft_body, ai_confidence (0 to 1), status (`pending` / `approved` / `rejected` / `auto_sent`), source (`pipeline` / `on_demand`) |
| `meeting_alerts` | pending meeting requests with availability |
| `email_threads`, `sender_profiles`, `user_rules`, `unsubscribe_preferences`, `cold_email_settings`, `sender_whitelist` | feature data |
| `execution_traces` (30-day TTL), `agent_memory`, `agent_episodes` (90-day TTL), `agent_decisions`, `agent_metrics` | agent observability |

Timeline task ids have the form `"{email_id}_{index}"`. Their statuses are stored per user under `statuses.{action_id}`.

## 4. API surface (all routes are prefixed with `/api`)

```
/auth        GET /google/url?state=  POST /google/callback  GET /me  POST /refresh  GET /consent-status
/gmail       GET /status  POST /sync  POST /process (10 emails per call)  POST /reprocess
             GET /emails?category=&limit=&skip=  GET /emails/{id} (marks read)  PUT /emails/{id}/category
             GET /threads/{thread_id}
/drafts      GET   POST /{id}/approve  POST /{id}/reject  PUT /{id}/edit  POST /{id}/refine {style}
             POST /generate/{email_id}  GET|PUT /settings/auto-send
/meetings    GET /pending  GET /upcoming  POST /{id}/accept|decline|dismiss|suggest|resolve-conflict
             GET /{id}/availability
/assistant   GET /timeline  POST /timeline/resolve {action_id, status}
/replies     GET /stats  GET /needs-reply  GET /awaiting  POST /nudge/{id}  POST /mark-replied  POST /mark-done
/analytics   GET /dashboard /volume /top-senders /top-domains /categories /hourly-pattern
/auto-reply  GET|PUT /settings  GET /log  GET /stats
/tone        POST /learn  GET /profile  GET|PATCH /context  GET /role  POST /refresh
/rules  /unsubscribe  /cold-emails  /senders/{email}/profile  /threads/{id}/summary  /agents/*
/events      GET /stream (Server-Sent Events, needs an Authorization header)  GET /status
/webhooks/gmail  POST (Gmail Pub/Sub push)
```

## 5. How processing works

1. **Sync** (`gmail_service.sync_emails`, guarded by a Redis lock per user). The first run backfills about 300 messages from the last 30 days. Later runs use the Gmail `history.list` API from the stored historyId. New messages are saved with `is_processed: false`.
2. **Process** (`pipeline.process_unprocessed_emails`, 10 at a time). Each email goes through `EmailProcessingGraph.execute` (the agents). The results are written to `emails`, user rules run, and SSE events (`email_processed`, `meeting_alert`) are pushed. If the orchestrator throws, the legacy task pipeline runs instead.
3. **Frontend sync button** calls `/gmail/sync`, then calls `/gmail/process` in a loop until a pass processes 0 emails.
4. **Drafts** are created by the response agent or on demand. Approving a draft sends it through `gmail_service.send_reply`.

## 6. Hard rules for every task

- **Do not `git commit` or `git push`.** Leave the changes in the working tree. The owner commits.
- One task per prompt. Do not start work that belongs to another prompt.
- Keep existing features working. When you delete a component, grep for imports first.
- Backend: async everywhere. Wrap blocking Google client calls (`.execute()`, `flow.fetch_token`) in `asyncio.to_thread`. Scope every Mongo query by `user_id`. Parse path ObjectIds safely: a malformed id returns 404, never 500.
- Never return internal exception text to clients.
- Frontend: TypeScript strict, no `any` unless unavoidable. No `alert()`; use `react-hot-toast`. Every interactive element is a real `<button>` or `<a>` with visible focus.
- Add a short comment on every bug fix explaining **why** the old behaviour was wrong.
- Add or extend tests for each backend fix you can test without live Google APIs (use `httpx.AsyncClient` with `ASGITransport` and `app.dependency_overrides[get_current_user]`).
- Before you finish, run all of these and fix every failure:
  - backend: `cd backend && ruff check app --select F,E9 && pytest -q` (set `APP_SECRET_KEY` and `JWT_SECRET_KEY` to any 40-character strings when testing)
  - frontend: `cd frontend && npx tsc -b --noEmit && npx eslint . && npx vitest run && npm run build`
- End every task with a short report: files changed, the bugs fixed (one line each), and anything you could not verify.

## 7. Design system: "Airmail"

The old UI was a dark glassmorphism theme with a lavender accent (#B19EEF), gradient text, neon glows, and an 8-column kanban inbox. It looked generic, broke in light mode (it used hard-coded `text-white` and `bg-white/5` everywhere), and was hard to scan. Replace it with the system below. Do not mix the two.

### 7.1 Concept

The look comes from an **airmail envelope**: cool white paper, navy ink, and the red and blue diagonal stripes on an envelope's edge. **Blue** is the working accent (primary actions, links, selection, unread). **Red** is reserved for "this needs you" (mail that requires action, risk warnings). The stripe is the one decorative device. It appears only:

- as a 6px band across the top of the app, landing page, and login,
- as a 4px left edge on email rows whose `suggested_action` is `ACTION REQUIRED` and that have not been replied to,
- as a small envelope mark next to the wordmark,
- as the frame around the product preview on the landing page.

Use it nowhere else. No gradients, glows, glass effects, or blur used as decoration.

### 7.2 Colour tokens

Define the tokens as space-separated RGB channels on `:root` and `.dark`, so Tailwind opacity modifiers work (`rgb(var(--x) / <alpha-value>)`).

| Token | Light | Dark | Use |
|---|---|---|---|
| `--paper` | 244 246 251 | 15 20 37 | app background |
| `--surface` | 255 255 255 | 22 29 51 | panels, lists |
| `--surface-hover` | 250 251 254 | 27 35 61 | hover |
| `--sunk` | 236 239 247 | 12 16 31 | recessed areas, chips, summary box |
| `--ink` | 24 31 58 | 231 235 246 | main text |
| `--muted` | 94 102 132 | 150 158 190 | secondary text |
| `--line` | 220 225 237 | 41 50 82 | borders and dividers |
| `--air-blue` | 43 72 168 | 128 153 255 | primary accent |
| `--air-red` | 196 44 56 | 255 112 118 | needs-you and risk |
| `--on-accent` | 255 255 255 | 12 16 31 | text on solid blue |
| `--fg` | = ink | 255 255 255 | backs the overridden Tailwind `white` |
| `--shadow` | 24 31 58 | 0 0 0 | shadow colour |

Tailwind config:

- `darkMode: 'class'`
- colours: `paper surface sunk ink muted line airblue airred onaccent`
- keep the legacy aliases `nexus.bg/card/cardHover/border/text/textMuted/primary/secondary/subtle`, mapped onto the new tokens
- **override `white` with `rgb(var(--fg) / <alpha-value>)`.** Older components use `text-white/70`, `bg-white/5` and `border-white/10`, and this makes them adapt to both themes. Where real white is needed (for example, on a solid red badge), write `text-[#fff]`.
- shadows: `glass` (1px, subtle) and `lift` (`0 12px 32px -12px`, for modals and menus)

Theme: light by default unless the system prefers dark. The user's choice is stored in `localStorage.nexus_theme`. Apply it in an inline script in `index.html` **before first paint**, so the page never flashes the wrong theme. One `useTheme()` hook is the single source of truth, used by the sidebar toggle and by Settings → Appearance.

### 7.3 Typography

- **Display:** Bricolage Grotesque Variable (opsz axis 12 to 96; weights 500, 650, 800). Use it for page titles, the greeting, email subjects in the reading pane, and the wordmark. Letter-spacing -0.02em.
- **UI and body:** IBM Plex Sans 400/500/600, plus 400 italic. Base size 15px, line-height 1.5.
- **Bundle the fonts** with `@fontsource-variable/bricolage-grotesque` and `@fontsource/ibm-plex-sans`, imported in `main.tsx`. Make no Google Fonts request: that is a privacy promise. Never put `@import` inside `@layer` (that is what broke fonts in the old CSS).
- Scale: page title 28px/650; Today greeting 40 to 48px/800; reading-pane subject 22px/650; body 15px; secondary 13px; metadata 11 to 12px.
- No all-caps labels, no tracked-out eyebrow labels, no monospace labels. Use sentence case everywhere. Use `tabular-nums` for times and counts.

### 7.4 Layout

Desktop (1024px and wider):

```
┌──────────────────── 6px airmail stripe ────────────────────────────────────┐
│ Sidebar 232px │ List 400–440px                │ Reading pane (flex)         │
│ wordmark      │ Title (28px display)          │ Subject (22px display)      │
│ [Sync now]    │ one-line description          │ sender, avatar initials,    │
│ Synced 4 min  │ [search, "/" hint]            │ date            [Archive]   │
│ ─────────     │ [lane filter chips]           │ ┌ Nexus summary (sunk box) ┐│
│ Today         │ ── Today ──────────── sticky  │ │ summary, "Needs action", ││
│ Priority   3  │ ▌Sender           9:41        │ │ priority, category ▾     ││
│ All mail   5  │ ▌Subject                      │ └──────────────────────────┘│
│ Needs reply 2 │ ▌Summary, 2 lines             │ Risk box (red, if any)      │
│ Tasks      4  │ ▌● Lane  ✎ Draft ready        │ Tasks from this email ☐     │
│ Calendar      │ ── Yesterday ──               │ The letter, always on white │
│ Insights      │ ...                           │ paper, remote images blocked│
│ ─────────     │ j/k move · e archive · / find │ Thread toggle               │
│ Theme, Settings, Sign out, email              │ [Reply composer footer]     │
└────────────────────────────────────────────────────────────────────────────┘
```

Tablet (768 to 1023px): sidebar plus list. Opening an email opens it in a full-height sheet.
Mobile (under 768px): top bar with menu button, title, and Sync. The sidebar becomes a drawer. Emails open in a full-screen sheet. Test at 390×844.

### 7.5 Views

- **Today** (the default view): date in small muted text, then "Good morning/afternoon/evening, {first name}." in 40 to 48px display, then **one plain sentence** built from real counts, for example "2 emails need you, 1 person is waiting on a reply and you have 3 open tasks." When everything is zero it says "Nothing is waiting on you. Enjoy the quiet." Below that: meeting requests to answer (if any). Then a two-column grid (1.6fr / 1fr):
  - left: "Needs you" (top 6 priority emails, "See all N" link) and "Waiting on your reply" (top 4)
  - right: "Coming up" (a compact agenda with a day label such as Today / Tomorrow / Tue 3 Dec, the time, the title, a Join link, and Done/Skip shown on hover) and "Tasks" (top 6 open tasks plus an add-task field)
  - first run with no mail: a "Bring in your mail" panel with a Sync button.
- **Priority:** emails where the category is not low-value and `priority_score >= 55`.
- **All mail:** everything, with lane filter chips. The lanes come from the role (`roleCategories.ts`), with a generic set as fallback: Work, Money, Codes & alerts, Personal, Promotions, Automated, Other. Each chip shows its count and is hidden when the count is 0.
- **Needs reply:** ids from `/replies/needs-reply`, minus replied mail.
- **Tasks:** "From your email" (from the timeline, can be ticked off, with a link to the source email), then "Your own" (localStorage `nexus_todos`), then "Show N completed" (expanding it allows undo).
- **Calendar:** meeting requests, upcoming events (with dates), and the auto-reply log.
- **Insights:** analytics charts (lazy-loaded) and the timeline or action centre.

All three list views group rows under sticky headers: Today, Yesterday, Earlier this week, Older. They sort newest first. **j/k walk the exact visible order.**

### 7.6 Components

- `.panel`: surface background, 1px line border, `rounded-xl`, `shadow-glass`. Use it for grouping only; do not wrap every item in a card.
- `.btn`, `.btn-primary` (solid blue, on-accent text), `.btn-ghost`; `.chip` (rounded-full, `aria-pressed="true"` gives an inverted ink fill); `.field` (input with a blue focus ring).
- **Email row:** sender (semibold when unread), time on the right, subject, then the summary or snippet clamped to 2 lines, then a meta line (lane dot and label, "Looks risky" in red, "Draft ready" in blue, "Replied"). An unread email gets a blue dot. A selected row gets a blue tint and a 3px blue left bar. A needs-action row gets the 4px airmail edge. The whole row is one `<button>`.
- **Sidebar item:** the active item is inverted (ink background, paper text). Counts are muted and tabular.
- **Letter body:** always on white paper (`bg-[#ffffff]`) with ink text, even in dark mode. It is the letter itself. Sanitise the HTML, strip `<style>` and `<link>`, open links in a new tab with `noopener noreferrer nofollow`, and **block remote images by default** with a line saying "N remote images blocked to stop tracking. Show them".
- **Reply composer:** "Draft a reply", then a textarea, a label saying "Reply to X. Nothing is sent until you press Send.", the style match %, chips (Polish, Shorter, More formal, More casual, Start over), and Discard / Send.
- **Toasts:** bottom-centre, ink background with paper text.
- Motion: only in response to user actions (sheets opening, toasts). Respect `prefers-reduced-motion`. No entrance animations, no hover animations on cards.

### 7.7 Writing in the UI

Plain, active, sentence case, from the user's point of view. Buttons say exactly what happens: "Sync now", "Draft a reply", "Send", "Archive". The toast after an action uses the same verb ("Archived", "Reply sent to Priya"). Errors say what happened and how to fix it, without apologising. Examples: "Gmail access has expired. Sign in again to reconnect your Google account." and "Couldn't archive this email." Empty states invite an action: "Nothing matches 'x'." with a Clear search button. No fake status chips (the old "System Active" chip goes) and no features that are not built (the old "Compose" command goes).

### 7.8 Accessibility (required)

- Visible `:focus-visible` outline (2px blue).
- Real buttons and links everywhere.
- Correct labels on inputs, and `aria-current` on the active nav item and the selected row.
- Dialogs use `role="dialog" aria-modal` and close on Escape.
- Colour contrast passes WCAG AA in both themes. Older `text-*-400` shades must become `text-*-700 dark:text-*-400`.
- The vitest-axe tests must keep passing.
