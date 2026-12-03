# BookSwap — neighborhood book exchange

React + Vite app for trading and selling books with neighbors: swipe
discovery, photo-first listings with catalog autofill, synced shelves (listings,
saved books, wishlist, reading), requests, chat, meetup scheduling, QR handoffs,
groups, reporting and blocking, and a neighborhood map.

## Run locally

```sh
npm ci
npm run dev
```

BookSwap always runs against a Supabase project. Set `VITE_SUPABASE_URL` and
`VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local` first (see Supabase setup). A build
without them shows a "can't connect to its database" screen with these steps instead
of running a disconnected copy.

Visitors who aren't signed in see the opening screen with **Sign up** and **Sign in**.
Everything else (browsing listings, publishing, saving, wishlists, messages) requires
an account. There is no guest mode, browser-only mode or sample data.

## Free integrations

- **Open Library + Google Books:** List a book → search suggests matches as you type
  (debounced and cancellable). Choosing one fills title, author, ISBN, format/edition,
  catalog cover, description (plain or structured Open Library text, cleaned), and a
  genre only when the subjects clearly point to one. ISBN, format and edition are only
  filled when you search by ISBN (a title search can't know which edition you own).
  Google Books is the fallback for search results and missing descriptions; set the
  optional `VITE_GOOGLE_BOOKS_API_KEY` (referrer-restricted) for it to be dependable,
  because keyless requests share a global quota and are often refused. Fields stay editable, late responses never
  overwrite your edits, and a missing description never blocks publishing.
  [Open Library API](https://openlibrary.org/developers/api).
- **Neighborhood:** setup uses the browser's location or an OpenStreetMap Nominatim
  search (user-initiated only). Coordinates are rounded to about 1 km.
- **Meetup places:** after an exchange is accepted and the requester offers times,
  the owner can find named cafés and libraries within 3 km, select one, and open it
  on OpenStreetMap. Results are cached for an hour. General suggestions remain
  available when the service is unavailable. [Overpass usage guidance](https://dev.overpass-api.de/overpass-doc/en/preface/commons.html).
- **Maps:** Discover → Map uses Esri World Imagery by default and
  OpenStreetMap for Street mode. Search, genre, condition, and radius filter the
  book pins. Imagery needs internet access and is not live. Keep provider credits.
  [Esri noncommercial terms](https://www.esri.com/en-us/legal/terms/web-site-service)
  and [OSM tile policy](https://operations.osmfoundation.org/policies/tiles/).

## Supabase setup

1. Create a free Supabase project.
2. Run `supabase/schema.sql`, then migrations `002_community_features.sql`,
   `003_demo_preview.sql`, `004_marketplace.sql`, `005_revamp.sql`,
   `006_remove_demo_data.sql` and `007_onboarding.sql` once each, in order, in the project's SQL Editor. The initial script is for a
   new project; its transaction creates the tables, RLS policies, atomic write
   function, a public cover bucket (5 MB limit), and realtime publication entries.
3. Copy `.env.example` to `.env.local`. Set `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_PUBLISHABLE_KEY` using the project's URL and publishable or legacy
   anon key. **Never use a secret or service-role key in Vite.** Restart the dev server.
4. In Authentication → URL Configuration, set the Site URL to your deployed app
   and allow `http://localhost:5173/**` plus your deployed origin's `/**` as redirect URLs.
   The app sends confirmation links to `/auth?mode=login&confirmed=1` and password
   reset links to `/auth/reset`; both are covered by the `/**` entries.
5. Keep email/password authentication and email confirmation enabled. Register an
   account, confirm your email, sign in, and choose your neighborhood. Supabase's
   built-in email sender is heavily rate-limited and meant for testing; for real users
   configure your own SMTP provider (Authentication → Emails → SMTP Settings) and set
   the sender name to **BookSwap**.
   **Email confirmation (recommended: on).** BookSwap is for real people meeting to
   exchange books, so every account should belong to a reachable inbox: confirmation
   blocks sign-ups with mistyped or someone else's address and makes sure password
   reset works later. The app reads the project's public `/auth/v1/settings` and follows
   what sign-up actually returns:
   - *Confirmation on:* sign-up sends the email and shows **Check Your Email** with
     **Resend Confirmation Email** (limited to one per minute), **Back to Sign In** and
     **Use a Different Email**. Opening the link signs the person in and continues to
     profile setup. Signing in before confirming explains it and offers a new link.
   - *Confirmation off:* sign-up returns a session and goes straight into the app; no
     email is promised or shown.
   - Expired or reused links, failed email delivery (for example SMTP errors), rate
     limits and already-registered addresses each get a specific message, and the form
     keeps what was typed. Check Your Email appears only after an email was really sent.
   Confirmation links expire per Authentication → Providers → Email → *Email OTP
   expiration* (default one hour).
6. Brand the auth emails: in Authentication → Emails → Templates, paste the matching
   file from `supabase/templates/` into each template and set these subjects:

   | Template | File | Subject |
   | --- | --- | --- |
   | Confirm signup | `confirm_signup.html` | Confirm Your BookSwap Account |
   | Reset password | `reset_password.html` | Reset Your BookSwap Password |
   | Magic link | `magic_link.html` | Your BookSwap Sign-In Link |
   | Change email address | `change_email.html` | Confirm Your New BookSwap Email |

Books are readable by signed-in users. Chats and requests are readable only by
their participants; wishlists only by their owner. All writes use a server function
that derives identity from the session, enforces ownership and status transitions,
and updates exchanges atomically. Public book coordinates are rounded to two
decimal places. Uploaded cover images are public; upload only book covers.
Realtime updates refresh the local cache, with a 20-second polling fallback and a
refresh whenever the tab regains focus.
The app waits for successful writes and surfaces failures without clearing forms.

Signing out does not delete account data; it clears this device's cached copy. Private request data means other users' received-book reputation counts are
not available; your own counts and public shared-book counts remain available.
Unused uploaded covers are not automatically removed. Wishlist matches appear in
the app; they do not send push notifications or email.

## Community features

- Listings are either for sale or for a book exchange. Exchange requests include
  the book offered; sales show an asking price and capture the agreed price when
  the verified handoff is completed. Payment is coordinated by the people in chat;
  BookSwap does not process payments.
- Condition uses a seller-confirmed guided checklist plus up to six compressed
  photos. The checklist suggests a grade from reported wear; it does not use AI
  or claim to inspect the photos.
- Price guidance only appears for an exact researched ISBN, print format, and
  condition with at least five active marketplace offers. It shows the middle
  range of asking prices, with source and date; it is not sold-price data. The
  current pilot covers only a few books, so most listings correctly say there is
  not enough comparable data yet.
- Wishlist matches use title and optional author, including titles in bundles,
  within the selected radius. Matches respect groups and blocked readers.
- Post a bundle of up to 10 book titles as one sale or exchange listing; the whole
  bundle changes hands together. Sales record the agreed price at verified handoff.
- Create or join open campus/dorm groups under Groups. Group listings require
  membership to read or request. These are open groups, not verified school affiliations.
- After a meetup is confirmed, the owner generates a real QR link. The requester
  scans it with their phone camera and explicitly confirms receipt while signed in.
  Codes last 24 hours and are consumed once; old direct completion is disabled.
- A completed recipient can relist a book for sale or exchange. Its journey keeps the original
  neighborhood and adds each recipient's rounded coordinates. Legacy handoffs
  without coordinates remain in the written history.
- The Community page shows live counts from listings you can see (available,
  requested, handoffs recorded this calendar month, readers with listings) and each
  joined group's handoffs this month. Bundles count as one handoff. There are no
  invented goals or sample numbers.
- Report a listing from its detail page. Reports are private to the reporter and
  project administrator, who reviews them through Supabase's reports table.
  Reports do not automatically hide listings. Blocking hides a reader's listings
  and rejects contact in both directions. Manage blocks and reports in Community;
  declining pending exchanges remains possible after blocking.

For an existing project, apply unapplied migrations in order: 002, 003, 004, 005, 006, then 007.
Migration 004 changes legacy gift/loan listings into book exchanges without
inventing prices, adds sale and exchange details, and records agreed sale prices.
It preserves existing rows and revokes browser access to internal functions.

Migration 005 (`005_revamp.sql`) is additive and safe on live data:

- New tables `profiles` (display name + rounded neighborhood, so the profile follows
  the account to every device), `book_decisions` (swipe saves and passes) and
  `reading_entries` (reading shelf). Each is readable only by its owner (RLS); writes
  go through `bookswap_action`.
- `addBook` now stores `sellerPhotos` (up to six, which must be in the uploader's own
  storage folder) separately from `catalogCoverUrl`, plus `description`,
  `descriptionSource`, `catalogSource`, `catalogId` and `edition`. It is idempotent per
  `draftId`, so a retried publish never creates a duplicate. It still writes the old
  `imageDataUrl`/`photoUrls` fields so older clients keep working.
- Existing listings are not rewritten. The app infers seller photos vs. catalog art
  for them (`src/lib/images.js`): seller photos first, then catalog art, then a
  designed fallback when there is no image or it fails to load.
- Saving or passing a listing checks visibility (blocking, groups, availability) and
  rejects your own listings.
- 005 can be re-run safely, and a unique index plus a lock ensure one listing per draft.
- If 005 hasn't been run yet, the app shows an admin notice and keeps working:
  sign-up, login, password reset, profiles (stored in the account's auth metadata,
  so they still follow the account), publishing with up to four seller photos,
  discovery, wishlists, requests, chat, meetups, QR handoffs, groups and safety tools.
  Until 005 runs, these are unavailable: saving/passing books (Discover explains this
  and keeps the card), the synced reading shelf, a fifth and sixth photo, saved
  descriptions/edition notes/catalog attribution, the separate catalog cover field,
  and duplicate-safe publish retries. After 005, profiles move into the table
  automatically on next sign-in.

On first sign-in after 005, favorites and reading entries a person kept in that
browser (the old local-only shelf) are imported into their account once.

Migration 006 (`006_remove_demo_data.sql`) deletes the retired school-preview sample
data: the 24 listings and six fictional readers that the old `demo_seed.sql` created,
identified by their fixed ids and `demoSeed = 'ctrl-us-v1'` marker, plus saves of,
requests on and blocks involving them. Fictional readers are removed only if they
have no email and nothing else refers to them. Real accounts and listings are not
touched, and it is safe to re-run. The old seed now lives only in
`tests/fixtures/legacy_demo_seed.sql`, where the tests use it to prove 006 removes
exactly that data. The app also hides any listing still flagged `isDemo`, and on
first load clears sample data and guest shelves that older versions stored in the
browser (listing drafts are kept).

Migration 007 (`007_onboarding.sql`) adds onboarding. It creates no tables: it wraps
`bookswap_action` (the 006 version is kept as `bookswap_action_v5`) with two actions,
`savePreferences` and `saveOnboarding`, which store reading interests and tour progress
inside the reader's own `profiles` row (readable only by that reader). `saveProfile`
keeps them when the name or neighborhood changes. It is safe to re-run. Until it is
applied, the questionnaire and tour still work, but answers are kept only on that
device and Account → Settings says so.

### Onboarding and how interests affect Discover

After profile setup, new readers answer three optional questions (genres or “I’m Open
to Anything”, favorite books or authors, and buy / exchange / both), then can take a
six-step guided tour over the real pages. Someone who signed up while listing a book goes
straight back to their draft; the questions and tour wait. Existing readers see a
one-time invitation on Discover. Account → Settings has Reading Interests and Replay Tour.
The tour blocks clicks on the page underneath, so it never saves, sends or publishes, and
shows labeled illustrations when there are no listings nearby.

Interests only reorder books a reader can already see. Distance, group visibility,
blocking and availability filter the pool first; explicit Discover filters still apply.
Within that pool the deck puts wishlist matches first, then named favorite books or
authors, then preferred genres, with a small nudge toward listings for sale (buy) or
swaps (exchange); earlier saves, distance and freshness break ties. Every fourth card is
from another genre (labeled “Something Different”). If fewer than three nearby books
match, Discover says it has added other genres; if none match, it says it is showing
everything nearby. See `src/lib/interests.js`.

## Vercel deployment

1. Import the GitHub repository into Vercel under the Hobby plan.
2. Use the Vite preset, `npm run build`, and output directory `dist` (already in
   `vercel.json`). Set the production branch to `master`.
3. Add the two public Supabase environment variables from above for Production
   and Preview (plus the optional `VITE_GOOGLE_BOOKS_API_KEY`). Deploy. A build
   without the Supabase variables shows a configuration error page. These variables are included in the browser bundle, so only
   use the publishable/anon key. The database policies protect the data.
4. Add the deployed app URL to Supabase Authentication settings, then test with
   two accounts on separate devices: post, request, accept, message, offer a time,
   confirm a meetup, and complete the exchange.

## Product analytics (PostHog)

The app sends a small, fixed set of study events to PostHog (project ID 734175).
Analytics is **off** unless both `VITE_POSTHOG_KEY` and `VITE_POSTHOG_HOST` are set,
and it only runs for signed-in accounts on the shared Supabase backend. Signed-out
visitors are never tracked, PostHog is not even loaded for them, and any listing
still flagged as retired sample data is never tracked.

| Variable | Value |
| --- | --- |
| `VITE_POSTHOG_KEY` | PostHog project token (Project settings → Project token, starts with `phc_`) |
| `VITE_POSTHOG_HOST` | `https://us.i.posthog.com` (US cloud) or `https://eu.i.posthog.com` (EU cloud), matching the project's region |
| `VITE_POSTHOG_TEST_MODE` | Optional. `true` adds `test_mode: true` to every event so team traffic can be filtered out |

Locally, put these in `.env.local` (git-ignored); `.env.example` keeps them blank.
In Vercel, add `VITE_POSTHOG_KEY` and `VITE_POSTHOG_HOST` under **Settings →
Environment Variables** for both **Production** and **Preview**, using the same values.
Set `VITE_POSTHOG_TEST_MODE=true` for Preview only (team testing), and leave it unset
in Production. Vite inlines these at build time, so redeploy after changing them.
The project token is a public client key, but keep it out of Git anyway.

Events: `listing_published` (listing_type, condition, book_count), `listing_selected`
(listing_type, discovery_source), `request_submitted`, `request_accepted`,
`availability_offered` (+ slot_count), `meetup_confirmed`, `handoff_completed`
(outcome event), all with `listing_type` (`sale` or `exchange`), plus
`comparison_submitted` (task, comparison) from the fixed-choice `/study-feedback`
page and `$pageview` with route templates such as `/handoff/:id`.

Privacy rules, enforced in `src/lib/analyticsPolicy.js` as PostHog's `before_send` hook:
only these events and properties leave the browser. Raw URLs, referrers, query strings,
QR/handoff codes, account and record IDs, titles and all free text are dropped. The
identifier is PostHog's random anonymous browser ID (`identify` is never called and no
person profiles are created). Click autocapture, session replay, exception capture,
heatmaps, surveys, feature flags and web vitals are disabled. Write events are sent
only after the save succeeds and are de-duplicated per record in the browser, so
retries do not double-count. In PostHog project settings, also consider enabling
**Discard client IP data**.

Vercel Hobby is for personal, noncommercial projects. Check current free quotas
for Vercel and Supabase before scaling up.

## Discover, listing and shelves

- **Discover** shows one book at a time. Swipe or drag right (or press →, or Save)
  to save it; left (←, or Pass) to pass. Vertical scrolling, photo taps and opening
  details never count as decisions. Undo (U) restores the last card, even mid-save.
  Passed books can be revisited from the end of the deck or Shelves → Saved. Filters
  cover genre, distance, condition, sale/swap and group, with Grid and Map views.
  Your own listings never appear. Motion respects reduced-motion settings.
- **List a book** is three short steps (book, photos, condition & offer) plus a
  preview. Bundle, group, edition and checklist details sit in expandable sections.
  Drafts autosave per account in IndexedDB, survive refreshes, failures, an
  unreachable backend and signing out,
  and uploaded photos are remembered so a retry doesn't upload them again. Success is
  shown only after the server confirms the listing. Prices and condition are never
  filled in for you.
- **Shelves** has My listings, Saved (with passed books), Wishlist (titles can be
  added before anyone lists them; nearby matches are shown) and Reading. Each has a
  bookshelf or list layout, search, sort and filters. Saved books that were removed or
  handed off stay visible as unavailable until you remove them.

## Validation

```sh
npm run build
npm run lint
npm test               # revamp, personal, community, marketplace, backend, analytics (Node)
npm run test:analytics # also runs the real posthog-js SDK in headless Chrome
npm run test:e2e       # browser end-to-end flows against a local Supabase stand-in
```

`tests/e2e/auth-flow.mjs` (part of `test:e2e`) drives every email-auth branch against
the stand-in, which delivers real confirmation and recovery links to a test mailbox:
confirmation on and off, resend, signing in before confirming, expired and reused
links, a failed email delivery, and password reset.

`test:revamp` covers photo ordering and legacy inference, catalog parsing and
fallback, gesture thresholds and per-account drafts. `test:e2e` builds the app,
starts `tests/e2e/emulator.mjs` (the real schema and migrations in embedded Postgres,
behind small GoTrue/PostgREST/Storage stand-ins over HTTPS) and drives Chrome through
sign-up with email confirmation, publishing with several photos, a failed save and
retry, swiping, undo, revisiting passes, wishlist and saves on a second device, a
request, privacy between accounts, account switching in one browser, draft restore,
older listings, and the signed-out path (opening screen → Sign up/Sign in → the
requested page). `tests/e2e/onboarding.mjs` covers the questionnaire, interests synced to a second
device, ranking and the broadened-deck message, the tour on mobile (reduced motion,
no listings) and desktop (real listings, blocked clicks, keyboard), and the one-time
invitation for existing readers. `tests/e2e/pre-005.mjs` runs the
same app against a database without 005, then applies 005 live. Catalog and geocoding calls
use fixtures there. It does not exercise hosted email delivery, realtime, or the
production Supabase project.

`test:analytics` checks the allowlist and success-only capture in Node, then runs the
real posthog-js SDK in headless Chrome (all network traffic intercepted) and inspects
the outgoing payload.

The embedded Postgres tests run the actual database schema with stand-ins for
Supabase auth and storage infrastructure. They cover chat privacy, owner spoofing,
exchange transitions, notes, and cover upload permissions. They do not test the
hosted Supabase email delivery or realtime transport.
