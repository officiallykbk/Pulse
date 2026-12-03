# Pulse Trust, Safety, Reporting, and Response Plan

**Status:** Active implementation plan  
**Scope:** Pulse web/PWA, moderation operations, and outside-app safety channels  
**Policy wording decision:** Use **Non-consensual content** as the category label. Do not introduce a separate sexual-content reporting category.

## Implementation checkpoint — 21 November 2026

The first vertical slice is implemented in the current worktree:

- shared typed targets and policy taxonomy;
- shared report dialog for videos, comments, and creator profiles;
- Non-consensual content follow-up flags and immediate-risk guidance;
- same-origin intake with idempotency, pseudonymous rate-limit keys, and stable references;
- real comment targets instead of IDs embedded only in free text;
- non-destructive database migration with safety cases and duplicate aggregation;
- moderator Reports queue with basic reviewed/dismissed outcomes;
- reporter receipts plus a Settings → Safety and Reports status screen;
- guest receipt retention on the current device and signed-in live status through RLS;
- outside-app `/safety/` Help Center and no-JavaScript `/safety/report` intake using the same case system.

Still pending from the roadmap:

- persistent block/mute controls;
- ad reporting;
- target evidence snapshots and append-only case events;
- specialist assignment, temporary distribution controls, and enforcement audit;
- reporter re-review, creator appeals, and notification delivery;
- legal, rights-holder, and emergency-partner intake.

## 1. Outcome

Pulse needs one reporting and response capability that works across every relevant surface, protects reporters, gives reviewers enough context to make consistent decisions, and keeps people informed without exposing private moderation details.

The system must:

- let signed-in and guest users report harmful content with minimal effort;
- support videos, comments, profiles/channels, ads, and future target types through one shared flow;
- provide a public outside-app route when someone cannot or does not want to use the app;
- prioritize urgent harm without allowing mass-reporting to become an automatic takedown tool;
- preserve evidence while limiting continued distribution of high-risk content;
- give human reviewers a safe, auditable queue and clear escalation paths;
- acknowledge reports and provide useful status updates;
- separate reports, support requests, policy appeals, and legal requests while allowing them to be linked into one case;
- remain usable on low-memory phones and unreliable 2G/3G connections.

## 2. Current Pulse baseline

Pulse is not starting from zero:

- Videos can be reported from `VideoOptionsSheet`.
- Comments and comment authors can be reported from `CommentsSheet`.
- Guests and signed-in users can submit through `POST /api/reports/submit`.
- Guest reports have origin checks, rate limiting, and duplicate detection.
- Reports are stored in the `reports` table with an `open` status.
- The admin console already supports video review, comment deletion, and user suspension.
- General feedback can be submitted from the Support screen.

The current implementation is not yet a complete safety system:

- Video reasons are broad and do not include the agreed Non-consensual content category.
- A comment ID is placed in `details` text instead of being stored as a real report target.
- Profiles/channels and ads do not have first-class report entry points.
- The admin console has no report or safety-case queue.
- Duplicate guest reports can be suppressed instead of being added as new evidence to an existing case.
- The client can fall back to a direct database insert, bypassing the shared intake rules.
- The comment “hide this person” action lasts only for the current open sheet.
- Reporters cannot view report status or request another review.
- There is no evidence snapshot, case history, enforcement history, notification outbox, or appeal record.
- Rate-limit keys and logs must be reviewed so raw IP addresses are not retained or logged.

## 3. Product principles

### Safety without forced account creation

Viewing and reporting are available to guests. Sign-in may improve status tracking but must not be required for an urgent safety report.

### Reporter privacy

The reported person must never receive the reporter's identity, contact information, device information, or report text. Reviewer access to reporter information is restricted to what is necessary for the case.

### No automatic guilt by report volume

Report count is a risk signal, not proof. Coordinated reporting must not automatically remove content or suspend an account. Temporary distribution limits may be used only under documented high-risk rules.

### Informative, not falsely reassuring

Pulse confirms receipt, explains the next step, and gives a reference number. It does not promise removal, disclose another user's punishment, or publish a response time the operation cannot reliably meet.

### One deep reporting module

Every user interface calls one small reporting interface. Target validation, category rules, duplicate aggregation, priority calculation, evidence capture, case creation, receipts, and audit events remain inside the module. This gives every reporting surface the same behavior and keeps policy changes local.

### Human judgment for consequential action

Automation may validate, prioritize, group, and temporarily limit distribution under approved rules. Permanent removal, account suspension, legal referral, and appeal decisions require an authorized human reviewer.

## 4. Policy taxonomy

Use stable machine codes and separately maintained user-facing labels. The initial taxonomy is:

| Code | User-facing label | Examples and notes |
|---|---|---|
| `non_consensual_content` | Non-consensual content | Content recorded, created, altered, or shared without the affected person's consent; include an option to say “This involves me.” |
| `child_safety` | Child safety | Possible exploitation, grooming, or endangerment involving a child. Always receives urgent specialist triage. |
| `harassment_threats` | Harassment or threats | Targeted abuse, stalking, intimidation, or credible threats. |
| `hate_abuse` | Hate or abusive content | Attacks based on protected or vulnerable characteristics. |
| `privacy_doxxing` | Privacy or personal information | Exposed addresses, phone numbers, identity records, or other private information. |
| `self_harm` | Self-harm or suicide concern | Content indicating immediate or potential danger to the person shown or posting. |
| `graphic_violence` | Graphic or violent content | Severe injury, violent acts, or credible incitement. |
| `impersonation_scam` | Impersonation or scam | Fraud, deceptive identity, phishing, or financial manipulation. |
| `spam_misleading` | Spam or misleading content | Repetitive promotion, engagement manipulation, or misleading metadata. |
| `copyright` | Copyright | Rights-holder claim; route to the dedicated rights workflow when available. |
| `other` | Something else | Requires optional detail text and normal triage. |

Category wording, examples, and enforcement guidance must be versioned. Existing values such as `inappropriate` and prefixed values such as `comment_hate` should be mapped to the new taxonomy during migration rather than discarded.

## 5. Reporting surfaces

### In-app surfaces

| Surface | Entry point | Context captured automatically | Immediate safety controls |
|---|---|---|---|
| Video player | More menu → Report | Video, uploader, current playback timestamp, app route | Hide this video; block creator |
| Comments and replies | Comment menu → Report | Comment, parent thread, video, author | Hide comment; mute or block author |
| Creator channel/profile | Profile menu → Report | Profile/channel and recent public context | Block creator |
| Search results | Result menu → Report | Video/profile and search entry point | Hide result |
| Advertisement | Ad menu → Report this ad | Provider, campaign/creative identifiers, placement, impression time | Hide creative for the session where possible |
| My Videos | Decision details → Appeal | Moderation decision and content version | Remove own upload; request review |
| Settings/Profile | Safety and Reports | User's submitted reports, status, blocking controls, safety help | Manage blocked accounts |
| Support | Safety issue shortcut | Opens the safety flow rather than generic feedback | Emergency guidance when appropriate |

Reporting must not be hidden behind sign-in or a generic support form. Reporting, blocking, feedback, and appealing are different actions and should be named separately.

### Outside-app surfaces

| Channel | Purpose | Requirements |
|---|---|---|
| Public `/safety/report` page | Report a Pulse URL, video, profile, comment, or ad without opening the PWA | Mobile-first, no sign-in required, CAPTCHA only after abuse signals, reference number on success |
| Safety Help Center | Explain policies, reporting, blocking, outcomes, and emergency limitations | Lightweight HTML, searchable, localized, accessible |
| `safety@` intake | Accessibility and exceptional cases that cannot use the form | Auto-acknowledgement, secure conversion into a safety case, attachment controls |
| Rights-holder form | Copyright and authorized-agent claims | Separate declarations and evidence requirements; link to safety cases when both apply |
| Legal/law-enforcement intake | Preservation and lawful requests | Identity verification, restricted access, documented approval path |
| Emergency partner path | Imminent risk involving child safety, credible violence, or active self-harm | On-call ownership and a jurisdiction-reviewed escalation procedure |
| Status and incident communication | Material platform-wide safety or availability incidents | No personal case data; coordinated with operations and communications |

Email must not be the primary urgent-reporting channel because it is harder to structure, secure, deduplicate, and monitor. The public form is the preferred outside-app path.

## 6. Shared reporting experience

The shared `ReportFlow` should be text-first and require no media upload.

1. Identify what is being reported.
2. Ask for one policy category.
3. Ask category-specific follow-ups only when they change priority or reviewer context.
4. Offer optional details, video start/end timestamps, and “This involves me.”
5. Offer block, mute, or hide controls separately from submission.
6. Explain reporter privacy before final submission.
7. Submit once and show a stable receipt even if the network response is retried.
8. Display a reference number, plain-language next step, and emergency limitation.

For Non-consensual content, the follow-up choices should include:

- This content involves me.
- I am reporting for someone else.
- The content appears to have been recorded, created, altered, or shared without consent.
- Private or identifying information is also exposed.
- A child may be involved.
- There is an immediate threat or risk of further harm.

Selecting “A child may be involved” routes the report to Child safety priority. Selecting immediate danger displays emergency guidance and triggers urgent triage; Pulse must not present itself as an emergency service.

### Required reassurance copy

Receipt:

> Report received. Your reference is **{reference}**. We will review the content against our safety rules. The reported account will not be told who submitted this report.

Urgent limitation:

> Pulse cannot provide emergency assistance. If someone is in immediate danger, contact the appropriate local emergency service or a trusted person who can help now.

Resolution:

> We completed our review. We took action where the content or account violated our rules. To protect everyone's privacy, we may not be able to share specific account actions.

No violation found:

> We completed our review and did not find a violation based on the information available. You can request another review or use block and hide controls if you do not want to see this content.

Never use copy such as “we read everything,” “this will be removed,” or “the person has been punished” unless the statement is demonstrably true for that case.

## 7. Reporting module and seams

### Client interface

All surfaces use the same interface:

```ts
interface SafetyReportingModule {
  submit(input: ReportInput): Promise<ReportReceipt>;
  getStatus(reference: string): Promise<PublicReportStatus>;
  requestReview(reference: string, note?: string): Promise<ReviewReceipt>;
}
```

`ReportInput` contains a typed target, category code, source surface, optional details, optional playback range, and safety flags. Callers do not decide priority, case assignment, duplicate behavior, or enforcement.

The production adapter uses same-origin HTTP. Tests use an in-memory adapter. Surface tests verify that the correct target context reaches this interface; reporting behavior is tested through the module's interface.

### Server implementation

The server implementation owns:

- session resolution without requiring authentication;
- schema and target validation;
- idempotency keys for weak or retried networks;
- abuse-aware rate limiting;
- pseudonymous network-abuse keys using a rotating HMAC, not raw logged IP addresses;
- category normalization and policy-version recording;
- evidence snapshot requests;
- duplicate aggregation into a case without discarding a reporter's submission;
- priority and queue selection;
- case and audit-event creation;
- notification/outbox creation;
- public receipt/status responses that do not reveal restricted information.

The direct Supabase fallback in the current `reportService` should be removed after the same-origin intake is reliable. Every production report must pass through the same server implementation.

### Target adapters

Each reportable target has an internal adapter that can validate and snapshot it:

- video;
- comment/reply;
- profile/channel;
- advertisement;
- moderation decision/appeal;
- external URL or unresolved target for outside-app intake.

Adding a future live stream, private message, native app, or new content type requires a target adapter and entry point, not a new reporting system.

## 8. Data model

Evolve the existing `reports` table without destructive migration. The target model includes:

### Reports

One row per user submission:

- internal ID and non-sequential public reference;
- reporter ID nullable, anonymous flag, and restricted contact preference;
- target type and target ID;
- category code and policy version;
- source surface;
- details and optional playback range;
- reporter safety flags such as “involves me” or “immediate risk”;
- public status and linked case ID;
- idempotency key, created time, and updated time.

### Safety cases

One investigation may contain several reports:

- priority and specialist queue;
- internal state, assignee, and SLA timestamps;
- risk signals and related-case links;
- decision code, rationale, and approval requirements;
- opened, reviewed, resolved, and reopened times.

### Target snapshots

Capture the state visible when the report was submitted:

- target metadata and author/uploader;
- comment text or video timestamp range;
- media object reference and content hash where available;
- ad provider/creative metadata;
- capture time and retention class.

Snapshots are restricted evidence. Reviewers should not need unrestricted database or storage access to investigate a report.

### Case events and enforcement actions

Use append-only records for assignments, views of sensitive evidence, decisions, status changes, notifications, preservation holds, removals, visibility limits, and account restrictions. Serious actions require a reason code and reviewer identity.

### Appeals and re-review requests

Keep creator appeals and reporter re-review requests distinct. Each points to the original decision and records the new reviewer and outcome.

## 9. Triage and escalation

These are internal operating targets, not public promises:

| Priority | Examples | Initial review target | Handling |
|---|---|---:|---|
| P0 Critical | Child safety with immediate risk, credible imminent violence, active self-harm emergency | 15 minutes while on-call is staffed | Specialist/on-call alert, evidence preservation, approved emergency procedure |
| P1 Urgent | Non-consensual content, doxxing, credible threats, rapidly spreading severe harm | 1 hour | Senior queue; consider temporary distribution limit using documented criteria |
| P2 High | Harassment campaigns, hate or abuse, impersonation scams, repeated violations | 8 hours | Risk-ranked human review and related-account check |
| P3 Standard | Spam, misleading metadata, ordinary copyright routing, other | 48 hours | Normal review queue |

If staffing cannot support a target, Pulse must narrow launch scope or adjust the internal target before advertising safety responsiveness.

### Temporary measures

For P0/P1 cases, Pulse may temporarily:

- stop recommendations while leaving evidence available to authorized reviewers;
- disable sharing or new comments;
- place the content behind an unavailable state;
- suspend upload privileges;
- purge or invalidate CDN copies after a removal decision.

Temporary measures require an audit event, expiry/review time, and a route to restore content if the report is not substantiated.

### Enforcement ladder

- no violation;
- user-level hide or block only;
- warning or required content edit;
- reduced distribution or feature restriction;
- content removal;
- temporary account restriction;
- permanent account removal;
- evidence preservation and legally reviewed external referral.

Enforcement considers severity, intent, reach, repetition, evasion, prior decisions, and risk to the affected person. Report volume alone is not an enforcement factor.

## 10. Human-review operations

Add a **Reports** area to the existing admin moderation console with:

- priority/SLA queue, specialist filters, and unassigned work;
- report target preview and evidence snapshot;
- safe video controls: muted start, blur, frame stepping, timestamp range, and no autoplay;
- related reports, related cases, prior enforcement, and uploader/account context;
- decision templates tied to the policy version;
- temporary-measure and enforcement controls with required reasons;
- escalation to senior, child-safety, legal/privacy, or on-call queues;
- second approval for permanent bans and legally sensitive external referrals;
- immutable case timeline;
- reporter update preview that excludes restricted internal information.

Reviewer protections include content warnings, optional blur/mute defaults, exposure rotation, breaks, wellness support, and the ability to decline or escalate a case without penalty. Quality scoring should prioritize consistent decisions, not cases closed per hour.

### Roles

- **Reviewer:** routine P2/P3 decisions and limited enforcement.
- **Senior reviewer:** P1 decisions, complex appeals, and permanent-removal approval.
- **Specialist/on-call:** P0 and legally sensitive categories.
- **Administrator:** role assignment and system configuration; does not bypass case audit requirements.

## 11. Abuse prevention and security

- Verify origin/CSRF for browser submissions while keeping the public form usable.
- Use server-generated idempotency keys or client request IDs so retries do not create accidental duplicates.
- Aggregate related reports; do not silently discard them.
- Rate-limit by account, pseudonymous network key, device risk, and target while providing an alternate path for urgent categories.
- Never log report details, raw IP addresses, email bodies, authentication tokens, or evidence URLs.
- Sanitize free text and filenames; scan attachments before reviewer access.
- Apply role-based evidence access and record every sensitive-evidence view.
- Keep reporter identity and contact fields out of general moderation queries.
- Use separate retention schedules for ordinary reports, serious-harm evidence, legal holds, and rejected attachments.
- Detect coordinated mass-reporting and malicious reports, but require human review before penalizing a reporter.
- Ensure account deletion does not destroy evidence subject to a documented, lawful preservation hold.
- Revoke CDN assets and derivatives when content is removed; hiding only the database row is insufficient.

Privacy, child-safety, evidence-retention, copyright, and law-enforcement procedures require jurisdiction-specific legal review before launch. The plan is an implementation and operations design, not legal advice.

## 12. Reliability, accessibility, and localization

- Keep the initial report payload small and text-only.
- Auto-capture IDs and timestamps so users do not have to upload screenshots.
- Preserve an unsent draft locally if the network fails, without storing evidence or sensitive text longer than necessary.
- Make submission idempotent and show whether retry is safe.
- Support keyboard, screen reader, focus management, high contrast, and reduced motion.
- Use plain language and avoid policy/legal jargon in the user flow.
- Separate message keys from policy codes so English copy can be improved and additional Ghanaian and regional languages can be added without database migrations.
- Ensure the outside-app form works without JavaScript where practical.

## 13. Metrics and oversight

Track operational performance without turning report details into product analytics:

- report entry-point availability and submission success rate;
- acknowledgement latency and queue age by priority;
- time to first human review and time to resolution;
- percentage of reports aggregated into existing cases;
- temporary measures restored after no violation;
- appeal and re-review overturn rates;
- repeat violations and enforcement evasion;
- coordinated/malicious reporting patterns;
- reporter status-view and update-delivery success;
- reviewer agreement, exposure load, and wellbeing indicators;
- disparities by language, region, account type, and category.

Do not optimize for removal count, ban count, or reviewer speed alone. Publish periodic aggregate transparency information only when sample sizes protect privacy.

## 14. Delivery roadmap

### Phase 0 — Policy and operating foundation

**Work**

- Approve taxonomy, definitions, examples, enforcement ladder, and policy versioning.
- Name Trust & Safety, engineering, privacy/legal, support, and on-call owners.
- Approve P0/P1 staffing and escalation procedures.
- Create reviewer decision guides and reporter communication templates.
- Define retention and evidence-access rules.

**Exit criteria**

- Every category has an owner, priority rule, decision guide, and user-facing copy.
- Urgent escalation has a staffed destination and backup contact.

### Phase 1 — Unified intake and immediate controls

**Repository work**

- Add `src/types/safety.ts`.
- Replace `src/services/reportService.ts` with the shared reporting module and HTTP adapter.
- Add `src/components/safety/ReportFlow.tsx` and `ReportReceipt.tsx`.
- Add target adapters to the server implementation under `functions/api/safety/` and `functions/_lib/safety/`.
- Add a non-destructive migration for typed targets, category codes, references, idempotency, policy version, and safety flags.
- Migrate existing reason values through a compatibility map.
- Remove the direct client database fallback.
- Replace raw-IP logging/rate-limit keys with pseudonymous abuse keys.
- Add persistent block/mute storage for signed-in users and a capped local adapter for guests.

**Surfaces**

- Upgrade video and comment reporting.
- Add profile/channel reporting.
- Add Non-consensual content and category-specific follow-ups.

**Exit criteria**

- Videos, comments, replies, and profiles use the same flow.
- Guests can report without sign-in.
- Retries are idempotent.
- The reporter receives a stable reference.
- No production report bypasses the server implementation.

### Phase 2 — Safety cases and reviewer console

**Work**

- Add cases, snapshots, case events, enforcement actions, and queue assignment.
- Add a Reports tab and case-detail view to `AdminDashboard`.
- Implement risk-based priority and duplicate aggregation.
- Add safe media review controls and specialist escalation.
- Link current video/comment/user enforcement to case events.
- Implement temporary measures with expiry and restoration.

**Exit criteria**

- Every new report reaches a visible queue or an existing case.
- Every decision and enforcement action is attributable and auditable.
- P0/P1 alerts reach a tested staffed channel.

### Phase 3 — Status, notifications, and appeals

**Work**

- Add Safety and Reports to Settings/Profile.
- Add public status lookup using reference plus a secure verification method.
- Add in-app and email acknowledgement/update adapters.
- Add reporter re-review and creator appeal flows.
- Add delivery retries and notification audit records.

**Exit criteria**

- Reporters can see Received, In review, and Resolved without seeing restricted details.
- Appeals are reviewed by someone other than the original decision-maker where staffing permits.

### Phase 4 — Ads and outside-app intake

**Work**

- Add ad target reporting and retain provider/creative context.
- Launch `/safety/report` and the Safety Help Center.
- Establish monitored `safety@`, rights-holder, legal, and emergency-partner intake.
- Convert external submissions into the same report/case model.
- Document after-hours coverage and incident communication.

**Exit criteria**

- Someone can report a Pulse URL without opening or signing into the app.
- External intake cannot create invisible work outside the reviewer queue.

### Phase 5 — Controlled automation and transparency

**Work**

- Add coordinated-reporting detection and re-upload matching only after enough reviewed data exists.
- Measure false positives before any automated temporary restriction expands.
- Add reviewer calibration, policy sampling, bias review, and transparency reporting.

**Exit criteria**

- Automation is monitored, reversible, and owned.
- Consequential actions remain reviewable by an authorized human.

## 15. Test strategy

Test through the reporting module's interface and keep surface tests narrow.

Required scenarios include:

- guest and signed-in submission;
- every target type and policy category;
- Non-consensual content priority and follow-up flags;
- child-safety and immediate-risk escalation;
- duplicate aggregation and idempotent retry;
- coordinated mass reports without automatic punishment;
- invalid/deleted/private targets;
- rate limiting with an urgent-category alternate path;
- target snapshot failure without losing the report;
- case creation, assignment, decision, enforcement, restoration, and audit history;
- reporter privacy in every response and notification;
- status lookup, re-review, and appeal authorization;
- CDN invalidation after removal;
- slow/offline network recovery, accessibility, and low-memory behavior.

Run policy-decision fixtures against every policy version so copy or implementation changes cannot silently change enforcement behavior.

## 16. Launch gates

Do not launch the expanded reporting promise until:

- a report cannot disappear between receipt and a reviewer queue;
- urgent queues are staffed and alerting has been exercised;
- reporter identity cannot be exposed to the reported person;
- reviewers can preserve evidence without sharing raw storage credentials;
- removal invalidates public delivery and cached derivatives;
- status copy has been reviewed for accuracy and privacy;
- appeal and restoration paths work;
- legal/privacy review has approved retention and external-referral procedures;
- dashboards measure queue age, failures, and notification delivery;
- an incident owner can disable a broken intake adapter without disabling all reporting.

## 17. Recommended first implementation slice

Start with a vertical slice that proves the shared design:

1. Introduce the typed report target and new category taxonomy.
2. Add the shared Report Flow to videos, comments, and profiles.
3. Store real comment targets and stable public references.
4. Add a basic Reports queue to the admin console.
5. Aggregate duplicates into a case instead of suppressing them.
6. Send a receipt and expose a simple signed-in report-status list.
7. Add persistent block/mute controls.

This slice produces immediate user value and establishes the module, data, and operations seams needed for ads, outside-app intake, appeals, and specialist escalation.
