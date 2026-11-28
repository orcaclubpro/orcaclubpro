# ORCACLUB - Payload CMS Development Guide

You are an expert Payload CMS developer working on ORCACLUB — Marketing, Web Development, SEO and AEO.

## Environment

- **Runtime**: Bun (primary) — always use `bun`, never npm/yarn/pnpm
- **Database**: MongoDB Atlas (mongoose adapter)
- **Framework**: Next.js 16.4 (Turbopack build) + Payload 3.94 + React 19.2, all pinned exact (co-located — same process, no separate CMS service)
- **Request proxy**: `src/proxy.ts` (Next 16's rename of `middleware.ts`; Node runtime) — redirects, 410s, exploit filter, in-memory rate limits
- **Upgrade is one-way**: Payload ≥3.90 rehashes a password on the next password login and older Payload can't read it. Rolling back below 3.90 after deploy means password resets. Never sign in with a password from a local 3.94 server against a prod DB still served by an older build.

```bash
bun run bun:dev                      # Start dev server (fastest)
bun run build:production             # Production build
bun run payload:generate             # Regenerate payload-types.ts — run after every schema change
bun run payload generate:importmap   # Regenerate import map — run after component path changes
bun run payload:migrate              # Run database migrations
bun run tsc --noEmit                 # Validate TypeScript
bun run lint                         # eslint . (flat config, eslint.config.mjs) — warnings OK, must exit 0
bun test                             # unit tests
```

## Project Structure

```
src/
├── app/
│   ├── (frontend)/       # Public website
│   │   ├── websites/     # Build offers: payload-cms, shopify (a service we sell), custom-commerce
│   │   ├── get-found/    # SEO/AEO/ads offers: seo, aeo, ai-search, ai-integration, local-visibility, google-ads, meta-ads, growth, audit
│   │   ├── care/ pricing/ industries/professional-services/ about/ contact/
│   │   ├── c/[slug]/     # Public project timelines (the ONE timeline URL; /timelines/[slug] + /orcaclub/projects/[slug] 308 here)
│   │   ├── oauth/authorize/  # MCP OAuth consent
│   │   └── login/, forgot-password/, reset-password/, setup-account/, privacy/, terms/, accessibility/
│   ├── (sonar)/sonar/    # Blog: listing, [channel], [channel]/[slug]
│   ├── (payload)/        # Payload admin (CMS interface) + auto-mounted REST API
│   ├── (spaces)/         # Client portal (see Client Portal Architecture section)
│   │   ├── session.ts    # getSessionUser() — cached auth; ALWAYS use inside (spaces)
│   │   ├── experience.ts # experienceFor(role) → 'staff' | 'client' (presentation only)
│   │   ├── preview.ts    # "View as client": effectiveExperience() + getPreviewClientId() (preview-actions.ts = enter/exit)
│   │   ├── view-context.ts # getViewContext(user) → {experience, previewing, activeAccountId}; canPreviewAccount()
│   │   └── u/[username]/ # Route-per-tab dashboard
│   │       ├── page.tsx            # Home tab + legacy ?tab= redirects
│   │       ├── tabs.ts             # Tab registry — id === route segment
│   │       ├── dashboard-data.ts   # Per-tab data loaders
│   │       ├── _views/             # View components, one per tab
│   │       ├── projects/ clients/ tasks/ files/ timelines/ packages/  # staff tabs
│   │       ├── analytics/                                             # staff tab
│       ├── invoices/ accounts/                                    # client tabs (orders/ redirects to invoices/)
│       ├── error.tsx not-found.tsx [...missing]/                  # portal error + 404 boundaries
│   │       ├── clients/[client]/   # Detail route (detail-data.ts = cached fetches)
│   │       └── projects/[project]/ # Detail route (detail-data.ts = cached fetches)
│   └── api/              # REST endpoints (see API Routes section)
├── components/
│   ├── ui/               # shadcn/ui primitives
│   ├── layout/           # Header, footer, nav
│   ├── sections/         # Page sections (hero, services grid, etc.)
│   ├── dashboard/        # Client portal components
│   └── payload/          # Custom Payload admin components (see Components section)
├── lib/
│   ├── payload/
│   │   ├── payload.config.ts   # Main Payload config (Users/Media/Leads/Categories/Tags/Posts defined inline here)
│   │   ├── collections/        # One file per collection (newer collections)
│   │   ├── hooks/              # Lifecycle hooks (see Hooks section)
│   │   ├── access/index.ts     # All shared access control functions
│   │   └── utils/              # loginTwoFactor, passwordReset, passkey*, unlockAccount, email templates, fieldEncryption
│   ├── auth/             # staffScope.ts (assignment scoping), safeRedirect.ts (same-origin callbackUrl)
│   ├── vault/session.ts  # HMAC-signed vault unlock cookie
│   ├── timeline-access.ts # resolveTimelineForViewer() — the one timeline gate
│   ├── stripe.ts         # Stripe singleton client
│   ├── stripe/           # Shared helpers: invoices.ts, customers.ts, retry.ts, webhook-handlers.ts
│   ├── google-calendar.ts
│   └── email/templates/
├── hooks/                # React hooks (client-side)
├── actions/              # Next.js Server Actions
└── types/payload-types.ts  # Auto-generated — never edit by hand
```

## Client Portal Architecture — (spaces)

The dashboard is **route-per-tab** — there is no client-side tab system. Each tab is a real Next.js route under `u/[username]/`; navigation is plain prefetched `<Link>`s, `loading.tsx` skeletons give instant paint, and `staleTimes` in `next.config.mjs` caches repeat visits.

| Piece | File | Rule |
|-------|------|------|
| Tab registry | `u/[username]/tabs.ts` | Single source of truth for tab ids, labels, icons, nav placement. **Tab id === route segment** — public contract, never rename. |
| Per-tab loaders | `u/[username]/dashboard-data.ts` | Each page fetches only its tab's data. Loaders use `select`/`populate` to trim payloads — when a view needs a new field, add it to the loader's `select`. |
| Cached auth | `(spaces)/session.ts` → `getSessionUser()` | Always use this inside `(spaces)` instead of `getCurrentUser` — `React.cache()` dedupes across layout, page, and metadata in one request. |
| Cached client account | `resolveActiveClientAccount()` in `dashboard-data.ts` | Use this (not `resolveClientAccount()`) in every client route — it returns the previewed account when staff is "viewing as client", else the user's own. `cache()`d. Returns null → render `<AccountNotFound />` (in `_views/`). |
| Detail-route data | `clients/[client]/detail-data.ts`, `projects/[project]/detail-data.ts` | `cache()`d findByID shared by layout + page + generateMetadata. Never call findByID for these docs directly in a route file. |
| Detail-route gates | `resolveClientDetailAccess(user, id)` / `resolveProjectAccess(user, id)` in the same `detail-data.ts` files | **Call the gate in the layout AND the page AND `generateMetadata`** (and the sprint/package sub-pages). Layout and page render in parallel, so a layout-only check does not protect the page. The project gate nulls `budgetAmount`/`currency` for the client experience. |
| View context | `(spaces)/view-context.ts` → `getViewContext(user)` | Cached `{experience, previewing, activeAccountId}`. Use it where a route needs both the preview-aware experience and the account it's scoped to. `canPreviewAccount()`: a `user` may only preview accounts they're assigned to. |
| Client loaders scope by `where` + `select` | `findClient*` / `loadClient*` in `dashboard-data.ts` | Client-tab loaders run with default access and an explicit `where` on the id from `resolveActiveClientAccount()`, plus an exact `select` (orders `depth: 0`, projects/proposals `populate` names only). **Why:** a staff previewer is the request user, so `user` + `overrideAccess: false` would scope to the staff member, not the client; and collection access can't trim fields. The `where` is the tenancy boundary and the `select` keeps staff-only fields (retainerRef, sentBy, Stripe ids, hourlyRate, botContext, assignee emails, budget) out of the RSC payload. When a client view needs a field, add it to that `select` deliberately. |
| Skeletons | `components/dashboard/LoadingSkeleton.tsx` | Every tab route has a `loading.tsx` composing these primitives. Without one, link prefetch does nothing and navigation shows a blank wait. |
| Nav | `components/dashboard/MobileBottomNav.tsx` | Builds links from `tabs.ts` via `tabHref()`; takes the resolved `experience`, not `role` — active state derived from pathname. |
| Experiences | `(spaces)/experience.ts` | `experienceFor(role)` collapses roles → `'staff' \| 'client'` for **presentation only**. Data scoping still distinguishes `admin` vs `user` (see loaders). |
| Client preview | `(spaces)/preview.ts` + `preview-actions.ts` | "View as client": staff pick a client (header `ClientViewSwitcher` / builder button) → `enterClientPreview()` sets an **httpOnly, staff-only** cookie → `exitClientPreview()` clears it. **Guard routes and nav with `effectiveExperience(user)`, not `experienceFor(user.role)`** — a staff previewer resolves to `'client'`. Cookie only sets data-scope target; access control is unchanged (only staff can set it). |

Legacy `?tab=<id>` URLs redirect to the routes in `u/[username]/page.tsx`. The old `orders/` route redirects to `invoices/`.

### Adding a dashboard tab

1. Add a `TabDef` to `STAFF_TABS` or `CLIENT_TABS` in `tabs.ts` (id = route segment)
2. Add a loader to `dashboard-data.ts` — `select` only the fields the view renders
3. Create `u/[username]/<id>/page.tsx`: guard with `await effectiveExperience(user)` (preview-aware — never `experienceFor(user.role)` in a route); client tabs load their account via `resolveActiveClientAccount()`; then call the loader and render the view
4. Create `u/[username]/<id>/loading.tsx` from `LoadingSkeleton` composites
5. Put the view component in `_views/`

### Dashboard themes — plug-and-play

The theme registry in `src/app/(spaces)/themes.ts` is the **single source of truth**. Themes swap `--space-*` CSS variables on `<html>` (custom system — no `next-themes`). Current themes: `sonar` (warm paper, **default**), `light` (neutral), `paper` (Charcoal, dark).

**Add a theme = add one `defineTheme({...})` entry to `THEME_LIST`. Nothing else to touch** — the Payload `dashboardTheme` dropdown (`themeSelectOptions()`), the `ThemePicker` theme slabs in the account sidebar, and the default (`DEFAULT_THEME`) all derive from the registry.

```typescript
defineTheme({
  id: 'ocean', label: 'Ocean', description: 'Deep blue',
  mode: 'dark',              // picks LIGHT_EXTENDED / DARK_EXTENDED text+card defaults
  accent: '#38bdf8', accentRgb: '56, 189, 248',
  bgBase: '#04121f',
  // overrides: { '--space-bg-card': '#0a2436' },  // only when deviating
})
```

`defineTheme` derives accent-dim/glow/soft, surface, nav-bg, and border from the accent + mode. After editing, run `bun run payload:generate` (the `dashboardTheme` enum is generated). Components consume vars via `var(--space-*)` / `bg-[var(--space-accent)]` — never hardcode `text-white`/`bg-black` in dashboard components (breaks light themes).

## CRITICAL SECURITY RULES

### 1. Always set `overrideAccess: false` when passing a user to the Local API

Without it, the user is ignored and the operation silently runs with admin privileges.

```typescript
await payload.find({
  collection: 'orders',
  user,
  overrideAccess: false, // REQUIRED whenever a user is passed
})
```

Exception by design: client-tab loaders in `(spaces)` scope by an explicit `where` on `resolveActiveClientAccount()` + `select` instead (see "Client loaders scope by where + select" above). Staff-side scoping for role `user` goes through `src/lib/auth/staffScope.ts` (next section).

### 1a. Staff `user` scoping: `src/lib/auth/staffScope.ts`

Role `admin` sees everything; role `user` sees only client accounts whose `assignedTo` contains them; clients are always rejected here. Use `assertAccountAccess` / `assertOrderAccess` in actions and routes (throw `StaffScopeError` with 401/403/404), `accountScopeWhere(payload, user, field)` to filter lists, `assignedAccountIds` (cached, `'all'` for exempt), `accountAccessError` (pure). `isScopeExempt(user, req)` = admin, or a `user` under the MCP marker (`isMcpRequest`), so the shared MCP account keeps full reach whatever its role. ~50 package/retainer actions still only check `role !== 'client'` (known follow-up).

### 2. Always pass `req` to nested operations in hooks

Missing `req` breaks transaction atomicity — the nested call runs in a separate transaction.

```typescript
await payload.update({
  collection: 'client-accounts',
  id: accountId,
  data: { accountBalance: total },
  req, // REQUIRED
})
```

### 3. Use context flags to prevent infinite hook loops

Check the flag before doing work, set it before the nested call.

```typescript
if (context?.skipBalanceUpdate) return doc

await payload.update({
  collection: 'client-accounts',
  id: accountId,
  data: { accountBalance: total },
  context: { skipBalanceUpdate: true },
  req,
})
```

### 4. Field-level access returns boolean only

No query constraints at field level — those belong at collection level.

```typescript
access: {
  read: ({ req: { user } }) => Boolean(user),
  update: () => false, // Never directly updated — calculated via hooks
}
```

### 5. Always verify webhook signatures

```typescript
stripe.webhooks.constructEvent(body, sig, process.env.STRIPE_WEBHOOK_SECRET)
```

## Collections (25 total)

Most collections have their own file in `src/lib/payload/collections/`; **Users, Media, Leads, Categories, Tags, and Posts are defined inline in `payload.config.ts`**.

Registered (order in `payload.config.ts`): media, clients, leads, categories, tags, posts, solutions, pages, users, client-accounts, orders, packages, package-work-entries, service-items, retainers, retainer-time-entries, webhook-events, projects, tasks, sprints, files, credentials, timelines, activity, oauth-grants. (Payload also adds its internal `payload-kv`, `payload-jobs`, `payload-locked-documents`, `payload-preferences`, `payload-migrations`.)

### Business Operations

| Collection | Slug | Purpose | Key Hooks |
|-----------|------|---------|-----------|
| Users | `users` | Admin/staff/client auth. Roles: `admin`, `user`, `client`. Auth strategies: local JWT, API key, OAuth (`src/lib/oauth/strategy.ts`) | `beforeLogin`, `createClientAccount`, `syncUserToClientAccount` |
| ClientAccounts | `client-accounts` | Central client record. Stripe customer id, account balance, `assignedTo` staff (a `user` who creates one is auto-assigned). `shopifyCustomerId` is legacy, read-only, never written | `createStripeCustomer`, `syncClientAccountToUser`, `clearClientAccountOnDelete` |
| Orders | `orders` | Financial records with line items. `pending → paid → cancelled` | `updateClientBalance` (afterChange + afterDelete) |
| Projects | `projects` | Project management with milestones, budget, dates | — |
| Tasks | `tasks` | Work items with status, priority, sprint, time tracking | — |
| Sprints | `sprints` | Groups tasks per project. `completedTasksCount` is read-only | — |
| Files | `files` | Documents attached to projects or sprints | — |
| Packages | `packages` | Service packages / proposals per client account. Proposals move `draft → sent` at real send points (`promoteDraftToSent`) | MCP money + line-term locks |
| PackageWorkEntries | `package-work-entries` | Planned/completed work logged against a proposal package, consumed by scheduled-payment invoices | — |
| Retainers | `retainers` | Monthly retainer agreements, one active per client | MCP money lock |
| RetainerTimeEntries | `retainer-time-entries` | Hours logged against a retainer, summed per cycle against the cap (`draft` = estimate, `logged` = counts) | — |
| ServiceItems | `service-items` | Line-item catalog for packages/orders | — |
| Credentials | `credentials` | Client-facing credentials attached to projects. Secrets are encrypted and field-read-locked; only the vault (`getVaultSecrets`) returns them | encrypt/decrypt |
| Activity | `activity` | Append-only portal event feed (also every `payload.sendEmail` via `withActivityLogging`, and MCP `agent-write` rows) | — |
| WebhookEvents | `webhook-events` | Stripe webhook idempotency tracker | — |
| OAuthGrants | `oauth-grants` | MCP OAuth connections — hashed codes/tokens, revoke via `revokedAt` | — |

### Content & Marketing

| Collection | Slug | Purpose |
|-----------|------|---------|
| Media | `media` | File uploads with image resizing (thumbnail, card, logo) |
| Clients | `clients` | Portfolio logos on homepage |
| Leads | `leads` | Contact/booking submissions. Status: `new → contacted → converted → lost`. `shopifyCustomerId` / `shopifyPasswordGenerated` are legacy, never written |
| Categories | `categories` | Blog taxonomy |
| Tags | `tags` | Blog keywords |
| Posts | `posts` | Blog content with draft/publish versioning. `revalidate` hook (afterChange + afterDelete) |
| Solutions | `solutions` | TOFU solution pages content (also uses revalidate hooks) |
| Pages | `pages` | CMS-managed pages |
| Timelines | `timelines` | Project timelines, viewed publicly only at `/c/[slug]` (optional access code) + PDF export, both via `resolveTimelineForViewer` |

## Access Control

All access functions live in `src/lib/payload/access/index.ts`. Always import from here — never inline logic in collection configs.

```typescript
anyone                    // Public, no auth required
authenticated             // Any logged-in user (any role)
authenticatedOrPublished  // Authenticated users OR published documents
adminOnly                 // role === 'admin'
adminOrUser               // role === 'admin' | 'user' (excludes clients)
adminOrAssigned           // Admins see all; users see only assigned items
adminOrProjectMember      // Admins see all; users see items from assigned projects
adminOrOwnClient          // Admins see all; clients see only their own account
adminOrSelf               // Admins see all; users see only their own user record
adminOrProjectMemberOrClient // Project members + the client who owns the project (Credentials)
adminOrUserOrOwnOrder     // Staff, or the client whose clientAccount owns the order
```

**Collection access matrix:**

| Collection | create | read | update | delete |
|-----------|--------|------|--------|--------|
| Users | adminOnly | adminOrSelf | adminOrSelf | adminOnly |
| ClientAccounts | staff (not clients) | admin all; `user` all; client only own account; **client with no linked account: none** | same as read | adminOnly |
| Orders | adminOrUser | adminOrUserOrOwnOrder | adminOrUser | adminOnly |
| Projects | adminOrUser | adminOrAssigned | adminOrAssigned | adminOnly |
| Tasks | adminOrUser | adminOrAssigned | adminOrAssigned | adminOnly |
| Sprints | adminOrUser | adminOrProjectMember | adminOrUser | adminOnly |
| Files | adminOrUser | adminOrProjectMember | adminOrUser | adminOrUser |
| Packages | adminOrUser | custom (admin all; `user` templates + no-client + assigned accounts; MCP exempt; owning client's proposals) | adminOrUser | adminOnly |
| PackageWorkEntries | adminOrUser | adminOrUser | adminOrUser | adminOnly |
| ServiceItems | adminOrUser | adminOrUser | adminOrUser | adminOnly |
| Retainers | adminOrUser | adminOrUser | adminOrUser | adminOnly |
| RetainerTimeEntries | adminOrUser | adminOrUser | adminOrUser | adminOnly |
| Credentials | adminOrUser | adminOrProjectMember (vault fields `username`/`password`/`secrets` read: never — not via REST, GraphQL or the admin panel; only `getVaultSecrets` returns them) | adminOrUser | adminOnly |
| Activity | internal (hooks) | adminOrUser | never | adminOnly |
| WebhookEvents | adminOnly | adminOnly | adminOnly | adminOnly |
| OAuthGrants | internal | adminOrOwnGrant | adminOrOwnGrant | adminOnly |
| Media | authenticated | anyone | authenticated | authenticated |
| Clients | authenticated | anyone | authenticated | adminOnly |
| Leads | anyone | authenticated | authenticated | adminOnly |
| Categories, Tags | authenticated | anyone | authenticated | authenticated |
| Posts | authenticated | authenticated or published | authenticated | authenticated |
| Solutions | authenticated | authenticatedOrPublished | authenticated | authenticated |
| Pages | adminOnly | authenticatedOrPublished | adminOnly | adminOnly |
| Timelines | adminOrUser | **adminOrUser** (public viewing goes through `/c/[slug]`, never REST/GraphQL) | adminOrUser | adminOnly |

## Hooks

All hooks in `src/lib/payload/hooks/`.

| File | Trigger | Purpose |
|------|---------|---------|
| `updateClientBalance.ts` | Orders `afterChange`, `afterDelete` | Recalculates `accountBalance` on ClientAccount by summing pending orders. Has retry logic for MongoDB write conflicts. |
| `beforeLogin.ts` | Users `beforeLogin` | **Currently passes all users through — 2FA is disabled.** See Authentication section. |
| `createClientAccount.ts` | Users `afterChange` | Auto-creates ClientAccount when a `role: 'client'` user is created. |
| `createStripeCustomer.ts` | ClientAccounts `beforeChange` | Finds or creates Stripe customer. Non-blocking. |
| `syncUserToClientAccount.ts` | Users `afterChange` | Keeps ClientAccount email/name in sync with User. |
| `syncClientAccountToUser.ts` | ClientAccounts `afterChange` | Keeps User email/name in sync with ClientAccount. |
| `sendTwoFactorEmail.ts` | Users `afterChange` | Sends 2FA setup email. Part of account-setup 2FA (login 2FA is bypassed). |
| `sendClientWelcomeEmail.ts` | Users `afterChange` | Sends welcome email to newly created client users. Non-blocking. |
| `clearClientAccountOnDelete.ts` | ClientAccounts `afterDelete` | Clears the ClientAccount linkage on the associated User. |
| `recordActivity.ts` | various + `withActivityLogging` email adapter | Writes `activity` feed rows (`logActivity`). |
| `revalidate.ts` | Posts + Solutions `afterChange`, `afterDelete` | `revalidatePath` for `/`, `/sonar`, `/sonar/[slug]`; also exports homepage/multi-path revalidate helpers. |

**Hook rules:**
1. Always pass `req` to nested Payload operations
2. Use context flags to prevent infinite loops — check AND set
3. External service hooks must be non-blocking — catch errors, log, never re-throw

## Integrations

All integrations use singletons and are non-blocking in hooks.

| Integration | Files | Key Behavior |
|------------|-------|-------------|
| **Stripe** | `src/lib/stripe.ts` + `src/lib/stripe/` | `stripe.ts` = singleton (API version `2025-12-15.clover`). Webhooks handled by `stripePlugin` in `payload.config.ts` (NOT an app route; handlers run under `waitUntil` from `@vercel/functions`, which must stay installed and in `serverExternalPackages`): `invoice.paid`, `invoice.payment_failed`, `invoice.voided`, `invoice.marked_uncollectible`. Idempotency via `WebhookEvents`. **Shared helpers — always reuse, never inline the sequences:** `stripe/invoices.ts` → `createStripeInvoiceForOrder()` (create→attach lines→finalize, amounts in **dollars**) and `fulfillOrderPaidOutOfBand()` (offline mark-paid, Stripe-first); `stripe/customers.ts` → `resolveStripeCustomer()` (validate→search-by-email→create); `stripe/retry.ts` → `retryOnTransientError()` (Mongo write-conflict retry). The **Payload** half of invoicing lives in `src/lib/orders/commitOrder.ts` → `commitOrder()` (create→verify persisted→void on failure) and `deliverInvoiceEmail()` (awaited, non-fatal send) — every one of the nine order-creation flows goes through them. **Payment method presets:** `stripe/paymentConfigs.ts` turns a Stripe payment method configuration (`pmc_…`) into an invoice's `payment_method_types`, since invoices cannot take a configuration id directly. Precedence: per-invoice choice → `ClientAccounts.defaultPaymentConfig` → `STRIPE_DEFAULT_PAYMENT_CONFIG` env → Stripe's own invoice template settings. Staff pick one via `<PaymentConfigSelect>`; the resolved id + name are stamped on the order. |
| **Google Calendar** | `src/lib/google-calendar.ts` | Service account with lazy init. Creates events with Google Meet links. `getAvailableSlots()` returns free 1-hour slots 9AM–5PM. |
| **Email** | `src/lib/email/templates/` | Nodemailer via Gmail SMTP. All sends are non-blocking. See `/docs/EMAIL_TEMPLATES.md` for the full design standard — **always follow it when creating or modifying any email template**. |

## Custom Admin Components

Location: `src/components/payload/`. After adding or changing a component path, run `bun run payload generate:importmap`.

Components are registered in `payload.config.ts` using **file paths** (not direct imports), relative to the project root.

| Component | Type | Purpose |
|-----------|------|---------|
| `CustomLogin.tsx` | Client | 2FA login UI — email step then code step |
| `CustomAccount.tsx` | Client | Account management panel |
| `Logo.tsx` | Server | Admin panel logo |
| `Icon.tsx` | Server | Admin panel icon |
| `BeforeLogin.tsx` | Server | Pre-login banner |
| `SendInvoiceButton.tsx` | Client | Send invoice from Order edit view |
| `ConvertToClientButton.tsx` | Client | Convert Lead → ClientAccount + User |
| `actions/CreateOrderButton.tsx` | Client | Floating action in admin nav actions |
| `order-creation/` | Mixed | Order creation workflow (customer selector, product search, cart, invoice summary) |
| `MarkAsPaidButton.tsx` | Client | Mark an Order paid from the edit view |
| `PasskeyManager.tsx` | Client | Manage WebAuthn passkeys from the admin account panel |
| `timelines/` | Mixed | Timelines builder: custom admin view (`TimelinesBuilderView`), nav link (`afterNavLinks`), preview tab |

**UI field pattern** — presentational only, stores no data:

```typescript
{
  name: 'sendInvoiceButton',
  type: 'ui',
  admin: { components: { Field: '/components/payload/SendInvoiceButton' } },
}
```

**Client Component hooks** — import from `@payloadcms/ui`:
- `useAuth` — current user
- `useDocumentInfo` — document id, collection slug
- `useFormFields(([fields]) => fields[path])` — prefer over `useForm()` to avoid re-renders on every keystroke

## API Routes

### Authentication

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/auth/request-login-code` | POST | Generate and email a login code |
| `/api/auth/verify-login-code` | POST | Verify code, create Payload session |
| `/api/auth/forgot-password` | POST | Send password reset email |
| `/api/auth/reset-password` | POST | Reset password with token |
| `/api/auth/complete-setup` | POST | Finish account setup |
| `/api/auth/passkey/*` | POST/GET | WebAuthn passkeys — `register-options`, `verify-register`, `authenticate-options`, `verify-authenticate`, `credentials` |
| `/api/auth/request-unlock`, `/api/auth/unlock-account` | POST | Locked-account recovery flow |
| `/api/oauth/register`, `/api/oauth/token` | POST | MCP OAuth — stateless client registration; code + refresh grants. Consent UI at `/oauth/authorize`, discovery at `/.well-known/oauth-*` |

### Business Logic

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/contact` | POST | Save Lead → confirmation + admin emails |
| `/api/booking` | POST | Create Lead + Google Calendar event |
| `/api/booking/available-slots` | GET | Available time slots for a given date |
| `/api/invoices/send` | POST | Send invoice email for an Order (staff; `assertOrderAccess`) |
| `/api/stripe/payment-links` | POST | Create a Stripe payment link for an Order (staff; assignment-scoped) |
| `/api/orders/[id]/fulfill` | POST | Fulfill an order (staff; `assertOrderAccess`) |
| `/api/orders/pulse` | GET | `count:latestUpdatedAt` fingerprint of the orders the caller can see; open tabs poll it and `router.refresh()` when it moves |
| `/api/timelines/[slug]/pdf` | GET | Timeline PDF — same gate as `/c/[slug]` (403 when a code is required; `private, no-store`) |
| `/api/packages/[id]/document/pdf` | POST | Proposal / invoice / SOW PDF preview |
| `/api/packages/[id]/recap/pdf`, `/api/packages/[id]/worklog/pdf` | POST, GET | Package recap PDF (server re-derives numbers); work-log sheet |
| `/api/retainers/[id]/pdf`, `…/proposal/pdf`, `…/recap/pdf`, `…/scope-recap/pdf` | GET/POST | Retainer statement, proposal, cycle recap and scope recap PDFs |
| `/api/users/theme` | POST | Save dashboard theme preference |
| `/api/projects/[project]/tasks` | GET | List tasks (staff GET routes kept pending a Vercel log check) |
| `/api/projects/[project]/sprints` | GET | List sprints |
| `/api/users/[username]/projects` | GET | List projects for a user |
| `/api/mcp` | POST | MCP server (see MCP section) |
| `/api/ops-views` | POST | Carbonara view mirror publisher (see MCP section) |
| `/api/health` | GET | Health check |

Public pages that act like endpoints: `/c/[slug]` (timeline, access-code gate via server action, rate-limited in `proxy.ts`), `/oauth/authorize` (MCP consent). Payload's own REST/GraphQL is mounted under `/api/[...slug]` and `/api/graphql`.

**Prefer Server Component queries over API routes** when inside `(spaces)/`. Server Components can call the Payload Local API directly:

```typescript
import { getPayload } from 'payload'
import config from '@payload-config'
import { headers } from 'next/headers'

const payload = await getPayload({ config })
const { user } = await payload.auth({ headers: await headers() })
const { docs } = await payload.find({ collection: 'orders', user, overrideAccess: false })
```

## MCP Server — agent access to staff operations

`/api/mcp` (`src/app/api/mcp/route.ts`) exposes staff operations over the Model Context
Protocol, so an MCP client (Claude Code, or Claude desktop as a custom connector) can draft
recaps, log work, build packages/SOWs, and manage milestones. Tools live in
`src/lib/mcp/tools.ts`.

**Auth** — two headers, both resolved by `payload.auth({ headers })` to a real staff user, which
is why the existing cookie-auth server actions run unchanged. The route rejects `role: 'client'`
callers at the door.

- **OAuth (primary)** — `Authorization: Bearer oc_at_…`. ORCACLUB is its own OAuth 2.1
  authorization server (`src/lib/oauth/`), so `https://orcaclub.pro/api/mcp` is added **once**
  as a claude.ai custom connector (Settings → Connectors) and follows the account to web,
  desktop, mobile, and Claude Code. Flow: 401 + `WWW-Authenticate` → `/.well-known/oauth-*`
  → client via Claude's metadata document (CIMD) or stateless `/api/oauth/register` →
  `/oauth/authorize` (staff consent, PKCE S256) → `/api/oauth/token`. Tokens are opaque; only
  SHA-256 hashes live in `oauth-grants` (revoke = set `revokedAt`). The `oauthAccessToken`
  strategy on `Users.auth.strategies` turns the Bearer back into the user.
- **API key** — `Authorization: users API-Key <key>`, for scripts. Provision ONLY via
  `node scripts/mcp-api-key.mjs` (Payload hides the field in the admin UI, and a malformed
  stored value breaks every read of that user).

| OAuth rule | Why |
|------------|-----|
| Redirects must pass `isAllowedRedirect` (Claude's callback or loopback) | Whatever a client registers. A staff member phished into approving can't send a code anywhere else. Widen with `OAUTH_EXTRA_REDIRECT_URIS`. |
| CIMD fetches only allowlisted hosts (`claude.ai`, `claude.com`, `OAUTH_CIMD_HOSTS`) | Fetching arbitrary client_id URLs from the server is SSRF. |
| Code redemption and refresh rotation use atomic `findOneAndUpdate` | A Local API read-then-write lets two concurrent requests redeem one code. |
| `OAUTH_ISSUER` for local testing | `.env.local` points `NEXT_PUBLIC_SERVER_URL` at prod; set `OAUTH_ISSUER=http://localhost:3000` when running the flow locally. |
| No `Authorization` header entry in `.mcp.json` | A local entry for the same URL hides the account connector in Claude Code, and a rejected header disables the OAuth fallback. |

**Stateless** — a fresh `McpServer` + `WebStandardStreamableHTTPServerTransport`
(`sessionIdGenerator: undefined`) per request, because nothing in memory survives between
Vercel invocations.

| Rule | Why |
|------|-----|
| Every tool wraps an existing `src/actions/` function | The actions own the auth checks, cap math, cycle anchoring, and closed-retainer guards. A second implementation against the Local API would eventually disagree with the app. |
| No tool moves money or reaches a client | No order creation, no Stripe call, no invoice, no email send. The agent drafts; a human reviews and sends. |
| Recap drafts persist narrative only | `Retainers.recapDrafts[]` stores `Partial<RecapData>` narrative keyed by `cycleStart`. Every number is re-derived from the cycle on read and merged via `mergeRecap`, which is server-authoritative on all of them — so no stored field can carry a wrong hour to a client. `pickRecapNarrative` in `src/actions/retainers.ts` is the allowlist. |
| `save_recap_draft` is not a send | It fills the composer for review. `sendRetainerRecapEmail` remains the only path to a client and is always staff-invoked. |
| Adding a tool | Wrap the action, never `payload.create/update` directly — the same rule as everywhere else in this codebase. |
| Write tools go through `guardedWrite` | Required `actor` (bot name or ccq task id, `src/lib/mcp/actor.ts`), per-tool field allowlist + money/Stripe key scan (`src/lib/mcp/writeGuard.ts`), one awaited `activity` row of kind `agent-write`. The shared MCP account is read-only on prices, Stripe ids and payment links: `create_package` lines carry no caller price: each is priced server-side from its catalog service item (`fillLinePriceFromServiceItem`), and `save_sow` rejects any changed money field. Add a new write tool to `WRITE_TOOL_FIELDS`. |
| Task tracking tools (plan step 2) | `task_create`, `task_update`, `task_list` (filter package/project/client/status/ownerBot/ccqTaskId), `get_package` (tasks + milestones + progress %, no prices), `get_project_progress` wrap `src/actions/taskTracking.ts` (user + `overrideAccess: false`). Tasks carry `package`, `ownerBot`, `ccqTaskId`, `qa{status,commit,date,reportLink}`, `lastActor`; the tracking fields are staff-only (`fields/staffOnlyFields.ts`). A task with a `ccqTaskId` completes only with `qa.status: pass` + `qa.commit` or `qa.reportLink`; the gate reads the **stored** `ccqTaskId` too, and `task_update` refuses clearing it or emptying a deliverables/checklist list that has rows (`trackedUpdateError` in `src/lib/tasks/qaGate.ts`; the item close gate judges stored rows a completing write drops, `closeGateSubject`). Progress math: `src/lib/tasks/progress.ts`. |
| Per-client digest (plan step 3) | `client_status` wraps `src/actions/clientStatus.ts` (user + `overrideAccess: false`); the roll-up is pure in `src/lib/tasks/clientDigest.ts`. Open = any status except completed/cancelled; counts pending / in-progress / blocked / waiting-chance / overdue, lists waiting-on-Chance and blocked first, open projects with next milestone, retainer hours only (no amounts) and draft files. `task_list.ownerBot` takes one owner or a list, so owner + status is one call. |
| Money is locked at the Payload level for MCP | `src/lib/payload/access/mcpMoney.ts`: the MCP route and every tool run inside `runAsMcp` (AsyncLocalStorage); `req.context.viaMcp` and OAuth/API-key auth also mark a request as MCP. A beforeChange hook on Packages/Retainers/Orders/ClientAccounts throws 403 on any MCP write that changes a money field (prices, fees, status, Stripe ids), whatever `overrideAccess` says; field access lets only `admin` with a normal login change them. `packages.lineItems[].stripePriceId` is staff-read-only. MCP **updates** also can't change a package line's price-setting terms (`quantity`, `hours`, `sourceServiceItem`, billing shape: `PACKAGE_MCP_LINE_TERMS`), and `create_package` bounds `quantity` 1–1000 / `hours` ≤ 1000. A SOW's money terms in `files.documentData` are locked for MCP updates by the Files hook `rejectMcpSowMoneyEdits` (`sowDocumentMoneyChanges`; non-money terms such as `contractTerm`, `revisionRounds`, `warrantyDays`, `bugSupportHours` stay editable). The MCP-only beforeChange specs `RETAINER_MCP_MONEY` (adds `status`, `tier`, `hoursPerMonth`, `pendingTier`, `pendingHoursPerMonth`, `deactivateOn`) and `CLIENT_ACCOUNT_MCP_MONEY` (adds `defaultPaymentConfig`, `accountBalance`) widen the lock for MCP without changing non-admin staff in the admin panel. Trusted recalcs pass `MONEY_RECALC_CONTEXT` (the balance hooks, for `accountBalance`); `settleRetainer` runs in `runOutsideMcp`. |
| Billed hours are locked for MCP | `log_work`, `create_draft_entry` and `update_time_entry` (`src/actions/retainers.ts` → `mcpCycleLockError`, rules in `src/lib/retainers/writeGuards.ts`): under the MCP marker, logged hours may be added, moved or re-sized only inside the **current** cycle, on both the old and new date, until the invoice that bills that cycle (the next cycle's order, which carries this cycle's overage in arrears) has stored status `paid` (rule #4, 2026-11-27: "lock only once the invoice is paid"). While it is `pending` (sent, unpaid) the write passes with a `warning` that the hours are not on that finalized invoice and need billing separately; a `cancelled` order (incl. a voided invoice) counts as not paid and gives no warning. Nothing about money or billing changes. Drafts may be placed in the current or a later cycle, never a closed one. Wording-only edits pass on any cycle; staff dashboard writes are unaffected. `create_draft_entry` and `log_work` both refuse a retainer that is missing or belongs to another client (`retainerOwnershipError`). |
| Carbonara view mirror | `POST /api/ops-views` (Fedora's publisher) needs staff auth + header `x-ops-views-secret` = `OPS_VIEWS_PUBLISH_SECRET` (timing-safe; unset/short = refused) + `actor: "orca"`. A publish replaces only the views it carries and writes an `agent-write` activity row (`ops_views_publish`). `ops_*` tools return the stored text unchanged plus a `{publishedAt}` content item. |

Testing: `npx @modelcontextprotocol/inspector` against a local dev server (with
`OAUTH_ISSUER`). claude.ai itself can only reach the deployed URL; it caches discovery docs
for ~5 minutes after a change.

## Authentication

**Login 2FA is bypassed** — `beforeLogin.ts` passes all authenticated users through (the file contains no re-enable scaffolding; enforcing 2FA again means writing the check back in). The account-setup `sendTwoFactorEmail` hook still emails a code on user create and sets `twoFactorVerified: false`, but the routes that redeemed it (`/api/verify-2fa`, `/api/resend-2fa`) were deleted (Nov 2026; no UI called them). `request-login-code` (CustomLogin) still refuses `twoFactorVerified: false`; flip that flag in the admin if a new staff user needs the code login.

| File | Purpose |
|------|---------|
| `src/lib/payload/utils/loginTwoFactor.ts` | Code generation, email sending, verification |
| `src/app/api/auth/request-login-code/route.ts` | Request code endpoint |
| `src/app/api/auth/verify-login-code/route.ts` | Verify code, create session |
| `src/lib/payload/hooks/beforeLogin.ts` | Currently: allow all |
| `src/components/payload/CustomLogin.tsx` | Login UI with email → code flow |

User fields: `loginTwoFactorCode`, `loginTwoFactorExpiry` (10 min TTL), `twoFactorCode`, `twoFactorExpiry`, `twoFactorVerified`

**Passkeys (WebAuthn) — active.** `Users.passkeyCredentials` array field; routes under `/api/auth/passkey/*`; `PasskeySetupPrompt` shows in the dashboard for users with no passkey (rendered by `u/[username]/layout.tsx`); `PasskeyManager` in the admin account panel; helpers in `utils/passkeyChallenge.ts` + `utils/passkeyRpConfig.ts` (built on `@simplewebauthn`).

**Account unlock**: `utils/unlockAccount.ts` + `/api/auth/request-unlock` + `/api/auth/unlock-account`.

## Development Workflow

### After schema changes

```bash
bun run payload:generate             # Always — keeps payload-types.ts current
bun run payload generate:importmap   # Only if component paths changed
bun run tsc --noEmit                 # Verify no TypeScript errors
```

### Adding a new collection

1. Create `src/lib/payload/collections/[name].ts` (new collections get their own file — only the six legacy ones live inline in `payload.config.ts`)
2. Import access functions from `src/lib/payload/access/index.ts`
3. Add hooks in `src/lib/payload/hooks/` following existing patterns
4. Register in `payload.config.ts` `collections` array
5. Run `bun run payload:generate`
6. Add `index: true` on any field used in `where` or `sort` queries; use the collection-level `indexes: [{ fields: [...] }]` array for compound indexes matching multi-field queries (`createdAt`/`updatedAt` are auto-indexed by Payload)

### Adding a new integration

1. Singleton client in `src/lib/[service].ts`
2. Operation functions in `src/lib/[service]/`
3. Hook attachments must be non-blocking (catch, log, don't re-throw)
4. Add idempotency tracking if webhooks are involved

## Business Context

ORCACLUB is a marketing, web development, SEO, and AEO studio. Two audiences: staff managing client work in the Payload admin, and clients viewing their own projects/orders in the `(spaces)/` portal.

**Service tiers:** Launch $1K–3K / Scale $3K–5K / Enterprise $6K–30K / Maintenance $300–1,200/mo

**Conversion funnel:**
```
/sonar/* (TOFU) → /websites/*, /get-found/*, /care (MOFU) → /pricing (BOFU) → /contact (Conversion)
```
Old `/services/*` and `/solutions/*` URLs 308-redirect (`src/lib/seo/redirect-map.mjs` → `next.config.mjs` redirects; retired paths get a 410 from `src/proxy.ts`).

**Key data flows:**
1. Contact / booking form → Lead (+ Google Calendar event for bookings) → confirmation + admin emails
2. Lead → ClientAccount + User → Stripe customer via hook (Shopify integration removed Nov 2026)
3. Order created → `updateClientBalance` → invoice sent → Stripe webhook → `paid` → balance recalculated

## Styling

- **Brand**: Intelligence cyan `#67e8f9` for CTAs and accents
- **Background**: Black with subtle gradients
- **Text hierarchy**: white → gray-300 → gray-400

### Font system

| Role | Font | Color |
|------|------|-------|
| ORCACLUB wordmark | `Cinzel_Decorative` (weight 700) — gothic display | `text-white` |
| Secondary labels (SPACES, EST, etc.) | System sans-serif (default) | `gradient-text` or `text-intelligence-cyan` |
| Body / legible text | System sans-serif (default) | `text-white` → `text-gray-300` → `text-gray-400` |

```tsx
// ORCACLUB wordmark — always Cinzel Decorative, always white
import { Cinzel_Decorative } from 'next/font/google'
const gothic = Cinzel_Decorative({ weight: '700', subsets: ['latin'] })

<span className={`${gothic.className} text-white`}>ORCACLUB</span>

// Secondary accent labels — regular font, gradient or cyan
<span className="text-sm font-semibold gradient-text tracking-widest">SPACES</span>
```

`gradient-text` is defined in `globals.css` — cyan to blue animated gradient on text. Never split ORCA/CLUB into separate colored spans on the wordmark — the full word is white in the gothic font.

**Path aliases** — always use these, never relative imports across directories:

```typescript
import config from '@payload-config'
import type { Order } from '@/types/payload-types'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
```

## Common Gotchas

| Gotcha | Fix |
|--------|-----|
| Local API bypasses access control | Set `overrideAccess: false` when passing `user` |
| `payload-types.ts` is stale | Run `bun run payload:generate` after schema changes |
| Import map is stale | Run `bun run payload generate:importmap` after component path changes |
| Hook triggers itself infinitely | Use context flags — check AND set before the nested call |
| Nested operation in separate transaction | Add `req` to all nested Payload calls inside hooks |
| Stripe webhook processed twice | `WebhookEvents` collection handles idempotency — always check before processing |
| 2FA flow appears broken | It's intentionally disabled — `beforeLogin.ts` passes all users |
| Client can see another client's data | Missing `overrideAccess: false` in `(spaces)/` query |
| `botContext` missing on a server read | Internal-only group on Packages/Projects/Tasks (`src/lib/payload/fields/botContext.ts`). It is stripped from every read without a **staff** `user` on the request, whatever `overrideAccess` says, so pass a staff `user` when server code needs it. Non-staff writes can't set or clear it. Never render it in `(spaces)` client views. |
| MongoDB write conflict in balance hook | `updateClientBalance.ts` has exponential retry — don't remove it |
| Dashboard view renders a blank/missing field | Staff loaders use `select` — add the field to the loader's `select` in `dashboard-data.ts` |
| New dashboard route shows nothing while loading | Add a `loading.tsx` (compose from `LoadingSkeleton.tsx`) — prefetch needs a loading boundary |
| Duplicate auth/doc fetches in `(spaces)` | Use `getSessionUser()` and the `detail-data.ts` `cache()` helpers — never raw `getCurrentUser`/`findByID` in both layout and page |
| "View as client" preview leaks/misroutes | Guard client routes with `effectiveExperience(user)` and load accounts via `resolveActiveClientAccount()` — the plain `experienceFor`/`resolveClientAccount` are preview-blind |
| Reinventing invoice numbers | An order's `orderNumber` = the finalized Stripe `invoice.number` (set at create in every invoice flow). Don't generate `INV-` — `nextOrderNumber()` survives only for non-Stripe placeholder orders (`linkScheduleEntriesToOrders`) |
| Inlining Stripe create/finalize or customer lookup | Use `createStripeInvoiceForOrder()` / `resolveStripeCustomer()` / `fulfillOrderPaidOutOfBand()` in `src/lib/stripe/` — never re-copy the sequences |
| Calling `payload.create({ collection: 'orders' })` directly | Always go through `commitOrder()` in `src/lib/orders/commitOrder.ts`. It writes the row, proves it survived its own afterChange hooks, and voids the finalized Stripe invoice if it did not — skipping it is how a client ends up billed with no order behind the invoice |
| Firing an invoice email as `;(async () => {})()` | Use `deliverInvoiceEmail()`. A floating promise is killed when the serverless function freezes after the action returns, so the send silently never happens |
| "Client account has no Stripe customer ID" dead ends | Use `resolveClientAccountStripeCustomer()` in `src/lib/stripe/customers.ts` — it validates, searches by email, creates, and persists the id, repairing stale/deleted ones instead of refusing to invoice |
| Passing a `pmc_…` to `stripe.invoices.create` | The Invoices API does NOT accept `payment_method_configuration` — only Checkout Sessions, PaymentIntents, SetupIntents and Billing Portal Configurations do. Use `paymentConfigId` on `createStripeInvoiceForOrder()`, which resolves the configuration to `payment_settings.payment_method_types` via `src/lib/stripe/paymentConfigs.ts` |
| Deriving invoice methods from a configuration by hand | Use `invoicePaymentSettingsFor()`. Two filters are load-bearing: `available === true` (the account default lists affirm/blik/giropay as ON while all three are unavailable — forwarding one fails the invoice) and membership in the invoice method union (19 of the 54 configuration keys have no invoice equivalent) |
| Package manager errors | Always use `bun`, never npm/yarn/pnpm |
| Layout gate doesn't protect the page | Layout and page render in parallel. Call the shared `cache()`d gate (`resolveClientDetailAccess` / `resolveProjectAccess`) in both, plus `generateMetadata` |
| Staff `user` sees an unassigned client's data | Scope with `staffScope.ts` (`assertAccountAccess`, `assertOrderAccess`, `accountScopeWhere`). Don't hand-roll `role !== 'client'` checks |
| Redirecting to a `callbackUrl` | Always `safeCallbackUrl(cb, fallback)` from `src/lib/auth/safeRedirect.ts` (same-origin paths only) |
| Showing a timeline publicly | Only via `/c/[slug]` / the PDF route, both through `resolveTimelineForViewer()` (`src/lib/timeline-access.ts`). Timelines REST read is staff-only |
| Reading credential secrets | Never in a loader. Loaders select metadata only; `getVaultSecrets(ids)` (`src/actions/credentials.ts`) returns secrets after a valid HMAC-signed unlock (`src/lib/vault/session.ts`); the UI fetches via `useVaultSecrets` and clears on lock |
| Read-modify-write on an array field (milestones, recapDrafts, tracked tasks) | Use `updateIfUnchanged()` (`src/lib/payload/updateIfUnchanged.ts`) — `updatedAt`-guarded update with re-read and retry |
| MCP edits to tracked tasks over REST | Tasks `beforeChange` `rejectMcpTrackedEdits` refuses clearing `ccqTaskId` or replacing/emptying deliverables/checklist under the MCP marker; append via `task_add_items` |
| MCP tool error leaks internals | Wrap catch blocks with `publicErrorMessage()` (`src/lib/mcp/publicError.ts`); 4xx caller-facing errors pass, others become a generic line + server log |
| Money totals include cancelled orders | Use `summarizeOrders()` (`src/lib/dashboard/summarizeOrders.ts`); show `orderNumber ?? 'Draft'`, never an invented number |
| Destructive click in the dashboard | Use `ConfirmDeleteButton` (two-click arm/confirm) |
| `middleware.ts` edits | It's `src/proxy.ts` on Next 16 (export `proxy`). Rate limits are in-memory per instance |
| `next lint` | Gone in Next 16. `bun run lint` = `eslint .` with `eslint.config.mjs`; keep it at 0 errors |

## Email System Rules

When creating or modifying any email template, **always read `/docs/EMAIL_TEMPLATES.md` first**. It contains:

- The full dark design standard (color tokens, typography, component snippets)
- When to use `baseEmailTemplate` vs a standalone template
- Copy-paste HTML for every reusable component (CTA, detail box, code display, warning, etc.)
- Step-by-step guide for creating a new template and registering it in `index.ts`
- The standard `payload.sendEmail()` sending pattern with logging
- Email client compatibility rules (inline styles only — Gmail strips `<style>` blocks entirely)

Key rules enforced by the doc:
- Never use `<style>` blocks or CSS classes — all styles must be inline
- Always send via `payload.sendEmail()`, never nodemailer directly
- Always include a plain text version
- ORCACLUB wordmark uses Cinzel Decorative font, split `#333333` ORCA / `#67e8f9` CLUB
- `from:` fallback is always `carbon@orcaclub.pro` (note: Gmail SMTP overrides this with `SMTP_USER` — see doc for fix options)

## Resources

- **Payload Docs**: https://payloadcms.com/docs
- **Payload LLM Context**: https://payloadcms.com/llms-full.txt (use via Context7 MCP)
- **Business identity**: `src/lib/brand.ts` — the single source for the business name, tagline, and contract description. Never hardcode either in a document, email, or page.
- **Project Reference**: `/docs/ORCACLUB.md` — comprehensive architecture doc
- **Email Template Standard**: `/docs/EMAIL_TEMPLATES.md` — design system for all emails
- **Cursor Rules**: `.cursor/rules/` — deep-dive context files per topic
- **Project Admin**: http://localhost:3000/admin
