# Nexus Mail: agent brief and task prompts

How to use this file

1. Save **Part 1** in the repo as `docs/AGENT_BRIEF.md`, and **Part 2** as `docs/AGENT_TASKS.md`. Every task prompt tells the agent to read the brief first, so you never paste the whole context again.
2. Run the prompts in **Part 2** one at a time, in order, in Claude Code or Antigravity. Each prompt is one task. Review and commit yourself between tasks.
3. Run **Prompt 9** last. It is a review pass that checks the other eight.

Every prompt already says "do not commit or push".

---

# PART 1: MASTER BRIEF (save as `docs/AGENT_BRIEF.md`)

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

---

# PART 2: TASK PROMPTS (run one at a time)

## Prompt 1: Backend: Gmail sync and Google auth correctness

```
Read docs/AGENT_BRIEF.md fully before you start. Follow its "Hard rules". Do not commit or push.

Task: fix the Gmail sync and Google auth bugs below. Verify each one against the current code first. If it is already fixed, say so and move on.

app/core/config.py
1. google_oauth_scopes lacks "https://www.googleapis.com/auth/gmail.modify", but the code calls
   messages().modify (mark as read). Those calls fail silently with 403. Add the scope.
2. Add a setting `gmail_webhook_token: str = ""` (it is used in Prompt 3) and document
   GMAIL_WEBHOOK_TOKEN in backend/.env.example.

app/services/auth_service.py
3. get_user_credentials builds Credentials with no expiry, so google-auth thinks the token never
   expires and never refreshes it. Set credentials.expiry from token_doc["token_expiry"], as naive UTC.
4. _store_tokens writes encrypt_token(credentials.refresh_token or ""), so a re-login without a
   refresh token wipes the stored one and background sync breaks. Only set refresh_token when Google
   returned one. Also handle a missing refresh_token when decrypting.
5. flow.fetch_token and the userinfo .execute() call block the event loop. Wrap both in asyncio.to_thread.

app/services/gmail_service.py
6. Incremental sync reads only the first page of history.list. Paginate with nextPageToken until it
   runs out, and keep the newest historyId.
7. Incremental sync only keeps messages labelled INBOX *and* UNREAD, so mail the user already read on
   their phone is never imported. Keep any new INBOX message.
8. _parse_gmail_message leaves received_at as None when the Date header is missing or unparseable. That
   breaks sorting, and the 30-day TTL never deletes the email. Fall back to internalDate (milliseconds
   since epoch). Make received_at timezone-aware UTC.
9. The sync Redis lock times out after 60s, but a 300-message backfill takes minutes, so a second sync
   starts halfway through. Raise the timeout to 600s.
10. send_reply: the "Re:" check is case-sensitive, so "RE: x" becomes "Re: RE: x". The body and
    subject are also not UTF-8 safe. Use MIMEText(body, "plain", "utf-8") and email.header.Header for
    the subject.
11. Add `async def archive_on_gmail(user_id, gmail_id) -> bool` that removes the INBOX label, runs the
    Google call in a thread, and returns False on any failure. Prompt 3 uses it.

Tests (backend/tests/test_fixes.py): when the Date header is missing or garbage, received_at comes from
internalDate in UTC; is_read follows the UNREAD label; the scopes include gmail.modify.

Run the checks listed in the brief and report as the brief describes.
```

## Prompt 2: Backend: AI pipeline and draft safety

```
Read docs/AGENT_BRIEF.md fully before you start. Follow its "Hard rules". Do not commit or push.

Task: make processing and drafting safe. These are the most serious bugs in the product. Verify each
against the current code.

app/ai_worker/pipeline.py
1. Both the orchestrator path and the legacy path call gmail_service.mark_as_read_on_gmail after
   processing. Nexus reading an email is not the user reading it, so every processed email turns up
   read in the user's real Gmail. Remove both calls. Re-sync is already de-duplicated by the unique
   (user_id, gmail_id) index. Mail is marked read only when the user opens it (GET /gmail/emails/{id}).
2. In the orchestrator path, the DB update, rules evaluation, and SSE pushes share one try block. Any
   exception after the email is saved (for example, summary_out.get("summary", "")[:100] when the value
   is None) falls through to the legacy pipeline, which runs every LLM task again: double cost, and
   possibly a double auto-reply. Move everything after persistence into a helper
   `_post_process_agentic(...)` with its own try/except that logs and never falls back. Only a failure
   of graph.execute itself, or of the persist step, may fall back to the legacy path.
3. Make it None-safe everywhere: (x.get("summary") or "")[:100], body_text or "", body_html or "".
   Skip action_items entries that are not dicts.

app/services/draft_service.py
4. create_draft auto-sends whenever auto-send is on and confidence >= threshold, including when the
   user just clicked "Draft a reply" (source="on_demand"). Add allow_auto_send: bool = True and pass
   False from POST /drafts/generate/{email_id}.
5. When auto-sending, the draft is saved as "auto_sent" *before* sending, so a failed send still looks
   sent. Send first, then insert the record.
6. approve_draft has no atomic claim, so a double-click or two tabs send the email twice. Claim it with
   find_one_and_update({status: "pending"} → {status: "sending"}). On send failure, set it back to
   pending and re-raise. On success, set "approved".
7. After a successful approve or auto-send, set emails.replied = True and emails.replied_at. Without
   this, the "Needs reply" list never clears.
8. edit_draft raises "Draft not found" when the body is unchanged, because modified_count is 0. Check
   matched_count instead.
9. Invalid draft ObjectIds must raise ValueError("Draft not found"), which becomes a 404, not a 500.

app/routes/draft_routes.py
10. msg.get("body_text", "")[:1500] crashes when the stored value is None, in both the generate thread
    context and refine. Use (x or fallback). The refine email lookup is missing a user_id filter: add it.
    Invalid ObjectIds in the path return 404. Add "casual" to the refine style error message.

app/services/reply_tracker_service.py
11. needs-reply returns email.get("summary"), but the pipeline stores ai_summary. Use
    ai_summary, falling back to summary.

Run the checks listed in the brief and report as the brief describes.
```

## Prompt 3: Backend: API hardening and the archive endpoint

```
Read docs/AGENT_BRIEF.md fully before you start. Follow its "Hard rules". Do not commit or push.

Task: harden the routes. Verify each bug against the current code.

app/main.py
1. The global exception handler returns f"Internal server error: {str(exc)}", which leaks internals.
   Return a generic message and keep the full error in the logs.

app/routes/gmail_routes.py
2. POST /process is limited to 5/minute, but the frontend calls it in a loop (10 emails per call, up
   to 15 passes). The sixth call gets a 429 and the UI tells users to "reconnect Google". Raise it to
   30/minute.
3. GET /emails: clamp limit to 1..200 (default 100) and skip to >= 0. Exclude archived emails
   ({"archived": {"$ne": True}}).
4. Add a helper _oid(value) that raises 404 on InvalidId, and use it wherever a path ObjectId is parsed.
5. PUT /emails/{id}/category rejects the role-specific categories that the UI shows. Accept the base 8
   plus every category from get_role_categories(role) for each role in ROLE_DEFINITIONS. Set
   category_overridden: True.
6. New: POST /emails/{email_id}/archive. It sets archived: True in Mongo, calls
   gmail_service.archive_on_gmail, and returns {"status": "archived", "gmail_archived": bool}.

app/routes/webhook_routes.py
7. The Gmail Pub/Sub webhook has no authentication: anyone can trigger a sync for any address and burn
   that user's quota. When settings.gmail_webhook_token is set, require ?token= to match (use
   hmac.compare_digest), else return 403.

app/routes/assistant_routes.py
8. The timeline uses email.get("sender"), but the field is sender_email.
9. If the calendar fetch fails (missing scope, Google down), the whole timeline returns 500 and the
   email tasks are lost. Wrap the calendar call, log it, and use an empty list.
10. /timeline/resolve doesn't accept "pending", so the UI cannot undo a completed task. Allow it.
11. action_id is inserted into the Mongo path statuses.{action_id}. Validate it against
    ^[A-Za-z0-9_-]{1,200}$ and return 400 otherwise. Do the validation before get_database().

Code health
12. app/models/schemas.py defines UserResponse twice; the enum one is shadowed. Rename the enum
    MeetingUserResponse.
13. app/agents/base.py uses WorkflowState without importing it (ruff F821). Import it under TYPE_CHECKING.

Tests: the webhook returns 403 with a missing or wrong token and 200 with the right one; resolve
returns 400 for "x.$set" and for an unknown status.

Run the checks listed in the brief and report as the brief describes.
```

## Prompt 4: Frontend: plumbing bugs (no visual work yet)

```
Read docs/AGENT_BRIEF.md fully before you start. Follow its "Hard rules". Do not commit or push.
Do not restyle anything in this task. Logic only.

src/api.ts
1. When the token refresh fails, queued requests are dropped and their promises never settle, so
   spinners run forever. Store {resolve, reject} per subscriber and reject them all on failure.
2. syncAndProcess(maxPasses = 15, onProgress?): return {failed, rateLimited, processed}. Treat a 429
   from /gmail/process as "rate limited, stop" rather than an error. Report the running total through
   onProgress.

src/hooks/useKeyboardShortcut.ts
3. Shortcuts fire while the user is typing. Typing "j" or "k" in a search box or in the reply textarea
   moves the selection, and Enter re-opens an email. Ignore events from input, textarea, select, and
   contentEditable, unless the key is Escape or a Ctrl/Meta combo, or allowInInputs is set.
4. The effect depends on the combo object, which is new every render, so the listener re-binds on
   every render. Depend on the primitive fields and keep the callback in a ref.
   Add a test: "j" in an input is ignored, Escape in an input fires, "j" on window fires.

src/lib/liveEvents.ts (new)
5. The SSE stream (/api/events/stream) needs an Authorization header, which EventSource cannot send,
   so live updates never worked. Write useLiveEvents(onEvent, enabled): read the stream with fetch() and
   a ReadableStream, parse "event:" and "data:" frames, skip keep-alive comments, reconnect with
   exponential backoff (capped), and abort on unmount.

Auth (src/lib/auth.ts new, src/pages/Login.tsx, src/pages/AuthCallback.tsx)
6. There is no OAuth state, so the sign-in flow is open to CSRF. startGoogleSignIn() creates 16
   random bytes as hex, stores them in sessionStorage (nexus_oauth_state), and calls
   /auth/google/url?state=. AuthCallback rejects the callback when state is missing or mismatched,
   handles ?error= (user cancelled), and shows a failure state with a "Back to sign in" link.

src/pages/Dashboard.tsx (logic only)
7. fetchDashboardData removes the token and redirects to "/" on any error, including a failing
   /drafts call or a network blip. Only a 401 should end the session, and the interceptor already
   handles that. Show an inline error banner with "Try again" instead.
8. Sync toasts: rateLimited → "Synced. The rest of your mail is processing in the background.";
   failed → "Some emails couldn't be sorted…"; a 400 from /gmail/sync → "Gmail access has expired. Sign
   in again…"; anything else → "Sync failed. Check your connection and try again."

src/pages/UserProfile.tsx
9. The Appearance toggle only changes local state on that page. It is not persisted and doesn't affect
   the app. Leave a TODO here; Prompt 5 wires it to useTheme().

Run the checks listed in the brief and report as the brief describes.
```

## Prompt 5: Design system foundation

```
Read docs/AGENT_BRIEF.md fully, especially section 7, before you start. Follow its "Hard rules".
Do not commit or push.

Task: put the Airmail design system in place. Change no screen layouts yet, except where it is needed
to keep things readable.

1. index.html: delete the Google Fonts links. Add the inline theme script that runs before first paint
   (section 7.2). Update the title and meta description in plain language.
2. Install @fontsource-variable/bricolage-grotesque and @fontsource/ibm-plex-sans. Import
   opsz.css, 400, 500, 600, and 400-italic in src/main.tsx, before index.css.
3. tailwind.config.js: darkMode 'class'; all the tokens from section 7.2, including the `white`
   override and the legacy nexus.* aliases; fontFamily sans = IBM Plex Sans, display = Bricolage
   Grotesque Variable; shadows glass and lift.
4. src/index.css: rewrite it. Token variables for :root and .dark; base styles (body 15/1.5,
   ::selection, :focus-visible, reduced motion); components .airmail, .panel, .btn, .btn-primary,
   .btn-ghost, .chip (with aria-pressed), .field, .h-display; .mail-html rules; .legal prose. Keep
   .glass-panel, .glass-button and .glass-button-primary as aliases so older screens still render.
   No @import inside @layer. Delete src/App.css if nothing imports it.
5. src/lib/theme.ts: useTheme() → {dark, toggle}, persisted to localStorage.nexus_theme. Wire
   Settings → Appearance in UserProfile.tsx to it, and remove that page's own light-theme wrapper.
6. Sweep these files so they work in both themes: MeetingAlerts, UpcomingMeetings,
   MailSpecialistTimeline, AnalyticsDashboard, AutoReplyLog, ErrorBoundary, UserProfile, Onboarding,
   AuthCallback, Legal, roleCategories.ts.
   - text-{color}-300/400 → text-{color}-700 dark:text-{color}-300/400
   - text-gray/slate-300/400/500 → text-muted
   - bg-black/xx → bg-sunk, except full-screen backdrops, which become bg-ink/40
   - text-white on solid blue → text-onaccent; text-white on solid red/green → text-[#fff]
   - remove decorative gradients, neon shadow-[...] glows, and the custom-scrollbar class
   Careful: gradient backgrounds on cards must become bg-sunk, not solid blue.
   If you script the sweep, don't use nested regex quantifiers; they backtrack catastrophically on
   large files.
7. Toaster in App.tsx: bottom-centre, ink background with paper text.

Check both themes by running the dev server and looking at /profile and /login. Then run the checks
listed in the brief and report as the brief describes.
```

## Prompt 6: App shell, Today, and Tasks

```
Read docs/AGENT_BRIEF.md fully, especially 7.4 to 7.7, before you start. Follow its "Hard rules".
Do not commit or push.

Task: rebuild src/pages/Dashboard.tsx as the app shell, and build the Today and Tasks views. The
inbox views come in Prompt 7. Until then, render a temporary placeholder for Priority, All mail and
Needs reply.

src/lib/mail.ts (new): the RawEmail type; Lane; LOW_VALUE categories; lanesFor(roleKey) (role lanes
from roleCategories.ts with their dot classes unchanged, so Tailwind can see them; generic fallback);
laneOf; isPriority (not low-value and score >= 55); needsAction (ACTION REQUIRED and not replied);
riskText; toThread(raw, draft?) → EmailThread (it must map ai_summary → summary); byNewest;
shortDate ("9:41" / "Tue" / "12 Nov"); humanCategory; initials.

Dashboard (shell):
- Data, loaded in parallel; only /gmail/emails is required, and the rest fall back to empty:
  /gmail/emails?limit=200, /drafts, /tone/role, /assistant/timeline, /replies/needs-reply,
  /gmail/status (last_sync), and /auth/me for the name and email.
- Sidebar: wordmark with the envelope mark; Sync now (shows "Checking Gmail…", then "Sorting… N"
  during the loop); "Synced N min ago" (aria-live, updates every minute); nav with counts (Priority =
  unread priority, All mail = unread, Needs reply, Tasks = open); theme toggle, Settings, Sign out,
  user email. Mobile: top bar plus drawer.
- 6px airmail stripe at the top. Error banner with Try again (from Prompt 4).
- useLiveEvents: email_processed, new_draft and reply_received trigger a refresh debounced to 2.5s;
  meeting_alert shows a toast and remounts MeetingAlerts.
- Shared mutations: markRead, removeEmail (archive), markReplied (also removes the email from the
  needs-reply set), setTaskStatus (optimistic update; POST /assistant/timeline/resolve with done or
  pending; roll back with a toast on failure); todos in localStorage nexus_todos.
- CommandPalette commands (update its tests): Sync Gmail now, Search mail (/), Go to Priority, Go to
  Needs reply, Go to Tasks, Switch light / dark theme, Settings, Sign out. Remove the fake Compose
  command. Restyle it with the tokens.
- Delete UserDropdown.tsx and the old Dashboard header (fake "System Active" chip, dead ⌘K chip,
  hard-coded "Meetings today: 0").
- Calendar view: MeetingAlerts, UpcomingMeetings, AutoReplyLog. Insights view: AnalyticsDashboard
  (React.lazy, so recharts loads only when the view is opened) and MailSpecialistTimeline.

src/components/views/TodayView.tsx and TasksView.tsx: build them exactly as section 7.5 describes,
including the briefing sentence logic, the first-run panel, and the TaskRow and AddTodo pieces
(exported for reuse).
MeetingAlerts: replace its own greeting header with "Meeting requests to answer N". Cards become
.panel with btn-primary Accept and btn Decline.
UpcomingMeetings: the embedded mode becomes the compact agenda (day label, time, title, Join, Done/Skip
on hover). The full mode title becomes "Coming up on your calendar", and every row shows its date.
The error state says "Calendar unavailable. Sign in again to reconnect Google Calendar."

Run the checks listed in the brief and report as the brief describes.
```

## Prompt 7: Inbox list and reading pane

```
Read docs/AGENT_BRIEF.md fully, especially 7.4 to 7.6, before you start. Follow its "Hard rules".
Do not commit or push.

Task: replace the kanban inbox with a list and reading pane, and plug it into the Priority, All mail
and Needs reply views from Prompt 6.

1. src/components/MailThreadCard.tsx: keep the EmailThread type export. Add summary, senderEmail and
   receivedAt to the type. Rewrite the component as the row described in 7.6, using forwardRef to a
   <button>, with props thread, onClick, isSelected, lane?, priority? (priority draws the airmail
   edge). This fixes the old bugs: pl-13 and ml-13 are not Tailwind classes, and the time overlay
   covered the badges.
2. src/components/inbox/InboxView.tsx (new): props title, description, threads, lanes,
   showLaneFilter, selectedId, onSelect, onRead, onArchived, onReplied, taskStatuses, onToggleTask,
   emptyState, searchRef.
   - Client-side search over sender, email, subject, snippet and summary. "/" focuses it, Escape
     clears it.
   - Lane chips (All mail only) with counts; chips with a count of 0 are hidden.
   - The visible list is filtered, then sorted with byNewest, then grouped into sticky day headers.
     j, k and the arrow keys walk the visible list in order. This fixes the old bug where j/k followed
     a priority-sorted list while the screen was sorted by date.
   - The selected row scrolls into view.
   - Wide screens (matchMedia, 1024px and up): auto-select the first row when nothing valid is
     selected, and show the reading pane. Narrow screens: open the EmailDetailModal sheet.
   - "e" archives the selected email (POST /gmail/emails/{id}/archive) and selects the next one.
   - A keyboard hint footer on desktop. Empty and no-results states as described in 7.7.
   - Delete SplitInbox.tsx. It had draggable columns, which interfered with clicking.
3. src/components/panel/EmailDetailModal.tsx: export EmailDetail (the pane) and EmailDetailModal (the
   sheet wrapper; Escape closes it; role="dialog").
   - On open: GET /gmail/emails/{id}, call onRead, then use Promise.allSettled for the thread and
     drafts requests. Cancel stale requests when the id changes. Show loading and error states.
   - The header, summary box, risk box, and tasks are as described in 7.6. Task checkboxes are
     persisted with onToggleTask(`${emailId}_${index}`) (the old checkboxes were cosmetic).
   - The reclassify chips call PUT /category.
   - The Archive button works (it was a no-op).
   - The body is sanitised HTML, prepared with DOMParser as described in 7.6 (remote images blocked
     until "Show them"), or plain text otherwise. The old modal showed only the snippet for HTML-only
     emails.
   - The reply composer is as described in 7.6. If the body changed, PUT /edit before /approve. After
     sending, call onReplied. Replace every alert() with a toast that names what happened.
   - Promotional, newsletter and spam mail get no composer.

Check it with a mocked API if there is no live backend. Playwright with page.route("**/api/**") works
well. Screenshot 1440×900 in light and dark, and 390×844. Run the checks listed in the brief and
report as the brief describes.
```

## Prompt 8: Landing, login, remaining screens, and bundle size

```
Read docs/AGENT_BRIEF.md fully before you start. Follow its "Hard rules". Do not commit or push.

1. Landing.tsx: remove GhostCursor and delete the file. Uninstall three and @types/three. New page:
   - 6px stripe, nav (wordmark, "Source code" link to the GitHub repo, "Sign in")
   - hero on the left: "Your Gmail, sorted before you open it." (44 to 64px display, 800), a
     two-sentence explanation, "Sign in with Google" (primary) and "Run it yourself" (GitHub)
     buttons, and the line "Free and open source under MIT. Bring your own AI key. Stored mail is
     deleted after 30 days."
   - hero on the right: a static preview of the real Today screen (greeting, briefing sentence, three
     email rows with realistic Indian-student content, "Coming up" and "Task from email" cells),
     framed by the airmail stripe.
   - a three-item feature strip: tasks from mail, meetings checked against your calendar, replies in
     your voice. Use plain icons, not numbered.
   - footer with Privacy, Terms and GitHub.
2. Login.tsx: stripe, wordmark, the heading "Sign in with your Gmail account", a plain explanation of
   exactly what Google access is requested and why, a "Continue with Google" button with the Google
   mark, and a terms line. Uses startGoogleSignIn from Prompt 4.
3. AnalyticsDashboard: categories that map to the same lane label show as duplicate legend entries
   ("Promotions 22", "Promotions 14"). Store the raw categories and merge them by label before
   charting. Fix the react-hooks exhaustive-deps warning.
4. App.tsx: lazy-load every page except Landing, inside one Suspense.
   Goal: no chunk over 500 kB in `npm run build`.
5. Look over Onboarding, UserProfile and Legal in both themes and fix any contrast or leftover dark-only
   styling.

Run the checks listed in the brief and report as the brief describes.
```

## Prompt 9: Final review (fresh session)

```
Read docs/AGENT_BRIEF.md fully. You are reviewing work done by another agent. You did not write it.
Do not commit or push.

1. Go through every numbered item in Prompts 1 to 8 in docs/AGENT_TASKS.md. For each one, confirm in
   the code that it is fixed, and mark it FIXED / PARTIAL / MISSING with a file:line reference.
2. Run all the backend and frontend checks from the brief. Paste the summary lines.
3. Start the frontend with a mocked API and click through every view in light, dark and mobile. Check:
   j/k order matches the screen; typing "j" in search doesn't move the selection; Archive removes the
   row and selects the next one; a task checkbox survives a reload; the theme survives a reload; no
   console errors.
4. Search for leftovers: alert(, bg-gradient, shadow-[0_0, text-white on solid blue, "System Active",
   "Compose", GhostCursor, fonts.googleapis, @import inside @layer.
5. Fix anything MISSING or PARTIAL that is small. List the rest with an exact suggested fix.
Report a table: item | status | evidence.
```

---

## Known gaps to leave for later (out of scope for these prompts)

- Many Gmail and Calendar calls in `gmail_service` and `meeting_service` still use blocking `.execute()` inside async code. Wrapping all of them in `asyncio.to_thread` is a separate refactor.
- SSE connections live in one process's memory. With several uvicorn workers, a user's events only reach the worker holding their connection. Use Redis pub/sub when scaling.
- `/events/status` is unauthenticated and exposes connection counts.
- Rules, Unsubscribe, Cold emails, Sender profiles and Agent traces have backend routes but no UI yet. They are good candidates for a Settings → Automation section later.
