# Pulse: Product, Platform, and Purpose

**A presentation script for developers and stakeholders**  
**Prepared:** 14 November 2026  
**Product identity:** “Short videos. Ghanaian energy.”  
**Evidence base:** The current local working tree, including uncommitted work, plus a local browser walkthrough and fresh automated checks. The checked-out commit is `753d6b7`; that commit alone does not contain everything described here. This document is not a certification of the deployed production environment.

## How to use this script

The numbered chapters are written to be spoken. Read the paragraphs under **Say**; use **Show** as your screen-sharing cue. Presenter notes provide qualifications and are not intended to interrupt every demonstration. The appendices contain detailed implementation facts, a feature inventory, a demo sequence, and questions you may receive.

Allow approximately **35–45 minutes for the presentation and demonstrations**, with another **10–15 minutes for questions**. For a shorter stakeholder meeting, prioritize chapters 1–5, 9–12, and 16–18. Developers will benefit particularly from chapters 6, 13–15, and Appendix B.

Use a prepared demonstration account for signed-in features and a separate authorized administrator account for moderation. The browser inspection for this document covered the guest experience with synthetic content; signed-in and administrative capabilities were checked in source code and tests, not through a newly completed live account walkthrough. Do not describe a demonstration as live-verified unless you have rehearsed it in the presentation environment.

## 1. Opening: what Pulse is

**Show:** The Pulse name, logo, and home feed.

**Say:**

“Pulse is a short-video platform built around a simple idea: people should be able to discover creators, enjoy local culture, and participate in a video community through an experience that fits the devices, connectivity, and payment habits they actually have.

“Our identity is ‘Short videos. Ghanaian energy.’ That gives the product a clear cultural starting point. We are building for Ghana and for people interested in Ghanaian creators and culture, while leaving room for an audience beyond Ghana.

“What exists today includes the viewing experience, creator discovery, account and profile features, social interactions, uploading, administration, advertising, payment integration, and the infrastructure that supports video delivery. These pieces give us a substantial product foundation to demonstrate and develop further.

“Today I will explain three things: what a person sees and does in Pulse; what the team has built underneath that experience; and what the product is intended to achieve commercially and operationally. I will also identify where the implementation still needs work before we can make a complete production promise.”

## 2. The problem and the audience

**Show:** A simple audience summary: viewers, creators, platform operators, and commercial partners.

**Say:**

“The starting problem is practical. A video service may look excellent on a powerful phone and a fast connection, yet become frustrating when a user has limited memory, expensive mobile data, or inconsistent network speed. For our target market, those constraints need to influence the product from the beginning.

“For viewers, the goal is accessible discovery: open Pulse, find something worth watching, move smoothly between videos, and return to creators or clips that matter to you.

“For creators, the goal is a recognizable place to publish and build an audience. A creator needs more than an isolated video. They need an identity, a channel, followers, responses, and a way for viewers to find their other work.

“For platform operators, the goal is control. We need to manage content, distinguish public content from restricted content, handle reports, understand product performance, and operate within a sustainable cost structure.

“For commercial partners, the opportunity is a platform with a defined audience and explicit advertising placements, alongside a paid viewing option. These are business hypotheses we can test. We are not presenting market share, revenue, or retention as established outcomes.”

**Presenter note:** The intended device profile includes low-end Android phones and constrained mobile networks. This is a design target. Actual device performance and network coverage still require representative measurement.

## 3. First entry, eligibility, and the visual language

**Show:** A fresh browser session with the age declaration, followed by the feed.

**Say:**

“The current app first asks the visitor to confirm that they are at least eighteen. The interface states that Pulse includes mature content. Confirming allows the visitor to continue; declining displays an access-restricted screen.

“This is a self-declaration. The product does not ask for an identity document or a full date of birth in this flow. It remembers the declaration locally and attempts to establish the corresponding server-side age token. That distinction matters: an age declaration is not independently verified proof of age.

“Once inside, the visual language is deliberately focused. We use a black background, white text, and a strong red accent. Video takes most of the available space. The logo, search, account upgrade, creator information, and interaction controls sit around the content.

“On a phone, the main navigation is Feed, Upload, and Profile along the bottom. On a sufficiently large desktop viewport, the app places the video experience in a centered portrait frame with a side navigation rail. This preserves the product’s mobile character while making it usable during desktop viewing and demonstrations.

“The interface adapts to different video shapes. Portrait material can fill the stage, while wider material can retain its proportions with a blurred poster behind it. The intention is to keep controls readable and avoid treating every upload as if it has the same dimensions.”

**Presenter note:** The Ghanaian cultural identity and the platform-wide 18+ entry rule both exist in the current product. Stakeholders need a deliberate launch position on the content model. Do not present Pulse as an unrestricted all-ages service.

## 4. The home feed: the primary product experience

**Show:** Swipe through several videos; point out the creator, caption, action rail, sound control, and progress line.

**Say:**

“The feed is the main experience. Each video occupies a dedicated vertical stage, and users move through the feed with snap scrolling. On desktop, keyboard shortcuts also support browsing and common actions.

“At the top are the Pulse identity, search, and a Go Pro entry point for viewers who are not already Pro. At the bottom-left of a video are the creator’s name and the caption. Longer captions can expand so that the feed stays compact while still allowing more context.

“The right-hand rail connects viewing to participation. The creator avatar opens the creator’s channel. A separate plus button handles following. Below that are likes, comments, saving, and sharing. We have deliberately separated visiting someone’s channel from following them, because those represent different intentions.

“A tap on the video toggles playback. For a signed-in viewer, a double tap supports liking with a heart response. Sound has a dedicated control, and a thin progress line communicates where the viewer is in the clip.

“The business purpose of this screen is discovery. The product purpose is to make the next useful action obvious: watch another clip, learn who made this one, join the conversation, save it, or share it with someone.”

**Presenter note:** The current right rail does not have a separate views button. View counts are visible in other contexts. The share icon opens a sharing and options sheet rather than immediately opening the operating system’s share dialog.

## 5. Guest, free member, and Pro member

**Show:** The guest upload/profile prompts, account modal, and the tier comparison in Appendix A.

**Say:**

“Pulse has three commercial and participation states: guest, free member, and Pro member.

“A guest can enter the viewing experience after the age declaration and explore public content. Guests can share videos, report a video, and save a small number of clips temporarily on the current device. They are asked to register when they want account-based actions such as liking, commenting, following, or uploading.

“Guest saving is a useful example of our conversion approach. A guest can save up to five videos. Those saved references expire after twenty-four hours. The app can also keep up to fifty temporary progress entries for continuity. This gives someone a useful experience before asking them to create an account.

“A free account adds a persistent identity and account-based participation. It also changes advertising frequency from an opportunity after every five content videos to one after every ten.

“Pro is the paid, ad-free tier. The displayed Ghanaian price is ten cedis per month. The clearest implemented Pro entitlement is removal of feed ads, with a Pro status treatment in the interface.

“The conversion logic is therefore understandable: begin with discovery, register when you want to participate and keep your activity, and pay if you value an ad-free experience. The current code does not enforce the one-hour guest viewing limit described in some early planning notes.”

**Presenter note:** Guest saved items exist locally, but the guest Profile screen currently presents a sign-in prompt rather than a complete guest Saved library. Do not demonstrate a guest library that is not exposed in the interface. Pro copy also mentions priority loading and supporting creators; separate priority delivery and creator payouts have not been established by this implementation.

## 6. Discovery and recommendation: how the feed is selected

**Show:** The feed, then a diagram or the ranking explanation in Appendix B.

**Say:**

“Pulse now includes a recommendation foundation. It has moved beyond simply requesting the newest videos and showing them in that order.

“The client requests a ranked feed in batches. The database function is designed to gather candidates from several sources: videos with stronger ranking scores, matching topics, followed creators, recent content with limited exposure, and a recent-content fallback. The aim is to balance relevance, freshness, and the opportunity for new material to be discovered.

“The feed also learns within the current session. Likes and saves provide positive signals. Moving away quickly can provide a negative signal. Topic, category, and creator weights influence the unseen part of the feed.

“The implementation takes care to preserve the current playback context. Reordering is applied to the unplayed tail, leaving the current video and its immediate next item in place. A user should not lose the clip they are watching because a ranking calculation changed.

“There are also diversity rules. Where enough alternatives exist, the ordering avoids repeatedly showing the same creator and limits consecutive videos from the same category. A short, ready-to-play clip can be preferred near the beginning to make the first encounter more immediate.

“This is a rules-based ranking system with explicit scores and signals. We can inspect it, test it, and tune it. Its presence does not yet prove improved retention, recommendation quality, or fairness. Those outcomes need real measurement.”

**Developer qualification:** Session adaptation is connected in the UI. Account-aware SQL logic exists, but `get_personalized_feed` currently goes through the public RPC client, even when the viewer is signed in. The follow graph and durable account affinities therefore need an authenticated routing check before being presented as functioning personalized inputs in the app. Completion is handled in watch-progress storage and optional insight records; the ranking library supports a `complete` event, but a direct player-to-session-ranker completion callback was not found. These are integration details to close, not claims of a fully verified recommendation system.

## 7. Search and public creator channels

**Show:** Open Search, enter a known test term, open a result, then open a creator avatar or handle.

**Say:**

“The feed supports browsing, while search supports intent. A viewer who knows what they want can search video titles, descriptions, and tags.

“The intended search path uses PostgreSQL full-text relevance. The interface waits briefly while the user types, cancels outdated requests, and presents thumbnails and useful video information. Selecting a result takes the viewer to that exact clip in the feed.

“Creator channels make discovery personal. A channel brings together the creator’s avatar, name, biography where available, follower and following counts, and public published videos. A viewer can move from one interesting clip into the creator’s wider body of work.

“This gives us two complementary ways to retain interest. Someone can follow a topic through search, or follow a person through their channel. The app also carries already-loaded creator information into the channel as a starting point while fuller data is fetched.

“The current channel is an in-app destination. Video sharing has its own durable watch URL, but we should not imply that every screen already has a separate public address.”

**Presenter note:** Full-text search and public profile reads depend on the relevant migrations and policies. Legacy fallbacks exist, so a successful search by itself does not prove the full-text function was used. Creator channel follower counts also need to be exercised in the guest environment before promising them in a live demo.

## 8. Participation: likes, comments, replies, saves, and sharing

**Show:** With a prepared member account, open comments, start a reply, show the action menu, and open the share sheet.

**Say:**

“The social layer turns a viewing service into a community product.

“Likes are stored against the signed-in account. Following creates a relationship with the creator. Saving is distinct from liking: it gives the viewer a private way to return to content without treating every useful clip as a public endorsement.

“The comments interface supports a structured conversation. A member can post a comment, reply to an existing comment, mark a comment helpful, and remove a comment they own. Replies are associated with a parent comment and are displayed beneath the conversation they belong to.

“The sheet includes loading and retry states, submission feedback, and confirmation before deleting an owned comment. It is designed around the mobile keyboard and appears above the application navigation. On larger screens, the layout makes room for a more comfortable reading experience.

“Comment controls also support reporting and temporarily hiding an author’s comments within the current sheet session. That local hide action is a viewing convenience; it is separate from an account-wide blocking system.

“Sharing connects Pulse to the places people already communicate. The app uses the device’s native sharing capability where available and clipboard copying as a fallback. A shared watch URL identifies the exact video. The edge route provides social preview metadata and a path back into the app.

“For stakeholders, this creates a discovery loop: a viewer finds a clip, interacts with it, discovers the creator, shares the clip, and gives another person a reason to visit.”

**Presenter note:** Reporting a video is available to guests without registration. The current feed asks guests to sign in before opening comments. There is no complete notification inbox, direct messaging system, or creator payout program demonstrated here.

## 9. Profile, identity, and continuity

**Show:** Profile tabs, Edit Profile, name suggestions, and a Saved or History item.

**Say:**

“The profile is the member’s home inside Pulse. It shows identity, membership status, and social counts, then organizes activity into My Videos, Liked, Following, Saved, and History.

“Editing a profile supports a display name, biography, and avatar. Names are checked for availability, and avatar images are processed for a more manageable display size.

“There is also a distinctive Ghanaian identity feature: suggested names in Traditional, Modern, and Global styles. The Traditional style draws on Akan day names and asks only for the weekday, rather than a complete birth date. The Modern style incorporates Ghanaian language and cultural references. These suggestions are optional; they make the onboarding experience feel connected to the product’s identity.

“Saved content and watch history help people continue a relationship with the app. A member can return to a clip from Saved or History. Resume positions are stored so that an unfinished video can continue from a previous point, while a completed clip can begin again.

“The app also includes a transition from temporary guest activity to an account. When authentication succeeds, it attempts to synchronize eligible local saves and progress. It removes local entries only after the server acknowledges them. That avoids treating signup as a reason to discard the useful activity that came before it.

“The intent is continuity: the app should remember what is useful to the person, with clear differences between temporary device state and account data.”

**Presenter note:** In the current Profile implementation, Saved and History items have explicit playback callbacks; My Videos and Liked currently render informational list items without those callbacks. Use Saved, History, Search, or a channel to demonstrate opening a clip. Resume is not a guaranteed data-saving feature, because seeking can fetch additional media segments.

## 10. Uploading and the creator supply side

**Show:** Upload in a prepared account; switch between File Upload and Direct URL; show the thumbnail and visibility options without publishing unprepared material.

**Say:**

“A video platform needs a repeatable way to bring in content. Pulse includes two submission modes: a local file upload and a direct media URL.

“The file flow supports selection or drag and drop, validates the file, reads its duration, and attempts to generate a thumbnail in the browser. A creator can also choose a custom poster. The current upload limit is approximately one hundred megabytes, with a maximum duration of ten minutes, even though the product’s viewing experience is centered on short video.

“The creator adds a title and description. Hashtag entry supports suggestions and autocomplete, which helps make the eventual content easier to categorize and discover.

“The visibility controls expose Public, Private, and 18+ Only. The upload experience includes progress, cancellation, a retry action, and a clear result. Accounts marked as banned see an upload restriction.

“The screen presents the action as Submit for Review. That communicates the intended publishing model: upload should create a submission, and the platform should control when it becomes public.

“For a file upload, the heavy processing belongs on a worker, not on the viewer’s phone. The browser handles interaction, validation, and preview generation; the server-side video pipeline handles encoding.”

**Critical presenter qualification:** The moderation intent is not fully enforced end to end. Direct URL submissions are marked `pending_review`, but the current transcoding worker marks completed jobs `ready` and active. Public feed queries include active `ready` videos. Do not say that every file upload waits for approval. Private and restricted storage isolation also needs completion before the visibility labels can be treated as a complete confidentiality guarantee.

## 11. Moderation and platform operations

**Show:** The Admin Moderation Console using an authorized demonstration account.

**Say:**

“Pulse includes operational tools as part of the platform. Administrators should be able to manage content through a deliberate interface rather than rely on manual database edits for everyday work.

“The moderation console has video, comment, and user areas. Video management includes filtering by status, category, and search text; approving or rejecting content; adding a rejection reason; editing categories and tags; and removing videos.

“Bulk actions support approving selected videos, assigning a category, and deleting selected items. These matter because moderation workload grows with the catalog. Reviewing a few clips individually is different from operating a daily content queue.

“Comment management allows an operator to remove inappropriate comments. User management includes banning and unbanning, with a reason that can be surfaced in the affected user’s experience.

“The moderation categories include Entertainment, Music, Dance, Comedy, News, Education, Sports, and Culture. These give operations a common vocabulary and also supply useful metadata for discovery.

“Reports are recorded through a separate reporting service. A video report can be made without an account, while comment reports can reference the comment and its author. This lowers the barrier to raising a safety issue.

“The operating model still needs named owners, review standards, escalation rules, and response targets. A moderation interface gives a team tools; it does not by itself create a staffed moderation operation.”

**Presenter note:** The current dashboard has video, comment, and user tabs. Do not describe a dedicated report-resolution queue, case-management system, automated content classifier, or review-notification inbox as built. The repository also identifies role and publishing-field protection gaps that require work before broad access.

## 12. Advertising, Pro, and the revenue model

**Show:** An in-feed sponsor placement, then the Go Pro modal in a prepared account.

**Say:**

“The revenue model has two implemented foundations: advertising within the free experience and an ad-free paid tier.

“Ads occupy designated positions between content videos. Guests have an ad opportunity after every five content videos; free members have one after every ten; Pro members have none. These are placement rules, not a guarantee that every opportunity will produce a paid impression.

“The ad integration uses VAST video responses and a configurable sequence of networks. The supported configuration includes ExoClick, TrafficJunky, AD-SFW, TrafficStars, and a custom source. Actual availability depends on approved publisher accounts, valid tags, and allowed network origins.

“When a video ad is filled, the interface applies a five-second countdown before skip becomes available. When there is no fill, the network fails, or the creative cannot play, the viewer is not trapped in a locked empty placement. The current fallback is an in-house sponsor card that can be skipped immediately. Data Saver also avoids requesting the heavy video ad flow.

“The intended advertising relationship is explicit: sponsored content appears in the feed, and a sponsor destination opens because the viewer chooses it. There are no product-designed pop-under placements or unsolicited tab-opening flows.

“The paid experience is presented at ten Ghana cedis per month. Mobile Money is the locally relevant option, with Moolre integration and Paystack fallback. Stripe is represented for global card checkout.

“Payment confirmation is handled on the server before an active subscription is recorded. That is the right entitlement boundary. However, provider integration code and a working live merchant business are different milestones. Provider acceptance, correct pricing, payment completion, refunds, and reconciliation still need operational verification.”

**Critical presenter qualification:** The Stripe button displays US$0.99, while the current initiating call sends 1,000 USD cents. The return/session verification path is also incomplete. Present global card checkout as unfinished. Server verification currently creates approximately thirty days of access; automated renewal, cancellation management, annual billing, and creator revenue sharing are not demonstrated capabilities.

## 13. The architecture beneath the interface

**Show:** The architecture map in Appendix B.

**Say:**

“The frontend uses React, TypeScript, Vite, and Tailwind. React provides the interactive screens, TypeScript gives us shared contracts, Vite builds the web application, and Tailwind supplies the styling system. Lucide provides icons, and Sonner provides feedback messages.

“The application is structured as a progressive web app. It has a manifest and a service worker that caches the application shell. This supports an installable web experience where the browser permits it. It does not mean that the video catalog is downloaded for offline viewing.

“Cloudflare Pages is the intended hosting layer, with Pages Functions for server-side routes. Those routes handle authentication, account requests, signed uploads, reporting, payment forwarding, media delivery, age declarations, synchronization, and video-share pages.

“Supabase provides PostgreSQL, authentication, and storage. Database migrations define the product model and access policies. The payment verification function runs in the Supabase function environment.

“Media processing is a separate Node.js and FFmpeg worker. This separation is deliberate: serving a page, updating a comment, and encoding a video have very different resource requirements.

“The current source is also divided into smaller feature areas. Feed behavior, player behavior, comments, channels, profile editing, search, uploading, upgrades, settings, and administration have their own components and hooks. That gives developers clearer places to make changes and test behavior.

“Navigation is currently coordinated by application state in App. It is not built on a general-purpose routing library. The explicit watch route provides shareable video links, while most other screens are internal application views.”

## 14. Playback, bandwidth, and device constraints

**Show:** The active / next / previous player model and the video-processing flow.

**Say:**

“Playback is one of the most consequential parts of this product. The feed uses list virtualization so that it does not keep a full video experience active for every record in the catalog.

“The player has four states: active, prefetch, paused, and idle. The active item plays. The next item can prepare a small buffer. The previous item can remain paused. More distant items release their source and HLS instance.

“That is a three-slot playback-resource strategy. We should describe it accurately: the virtualizer can keep additional surrounding card and video elements mounted as scroll anchors. The current code does not literally guarantee only three video DOM nodes.

“For adaptive video, Pulse uses HLS. The worker can generate a four-level H.264 ladder from 240p through 720p with short, approximately two-second segments. A lower rendition gives the player a smaller stream when bandwidth is constrained, while higher renditions can improve quality where the connection allows it.

“Data Saver selects conservative HLS settings and smaller buffers. There are also autoplay controls, system fonts instead of downloaded web fonts, and media routes intended to improve delivery through the edge.

“These choices express the engineering intent: reduce unnecessary work, reduce avoidable transfer, and make the next video easier to start. We still need to measure the result on the real devices and mobile networks we are targeting. A performance target is not the same as a measured service guarantee.”

**Presenter note:** The documented targets include a Lighthouse score above 90 and playback startup under two seconds. Neither was freshly measured for this presentation. Do not promise universal 2G playback, instant swipes, a fixed memory ceiling, or zero mobile-data charges. Data Saver cannot force an arbitrary single-file MP4 URL to become a lower-bitrate encode.

## 15. Privacy, authentication, and user control

**Show:** Settings, privacy controls, and the simplified account-request path.

**Say:**

“Trust is part of the product design. Account requests are routed through first-party server endpoints. Authentication uses server-managed HttpOnly cookies, so the normal application flow does not persist account access and refresh tokens in browser web storage.

“State-changing account requests include cross-site request protections, and the server forwards the user’s authorization to Supabase so that database access policies can still apply. Public content can use a separate public client.

“The app also tries to remain usable when browser storage is restricted. Storage access is wrapped so that privacy settings or browser extensions are less likely to produce a blank application. An error boundary provides a recovery surface for render failures.

“In Settings, a member can manage autoplay, Data Saver, and optional viewing insights. The insights preference is off by default. The intended collection is one summarized record for a video session, subject to a ninety-day cleanup policy, rather than a continuous stream of detailed playback events.

“There are export and deletion controls, along with Terms, Privacy, and a support contact. Export prepares a JSON copy of several account data categories. The account deletion interface removes application data and signs the user out, but complete deletion of the authentication identity and associated media still needs a finished server-side lifecycle.

“We should also be precise about telemetry. Pulse has first-party funnel events and advertising integrations. Privacy-conscious design means being clear about what is collected, why, and for how long. It does not justify an absolute claim that the whole service has no tracking or third-party data flows.”

**Presenter note:** The current consent text says viewing summaries are not used for ranking, while the latest migration connects completion and skip summaries to ranking counters and affinities. Policy text, consent semantics, and implementation need reconciliation before launch. A rate-limit mechanism and security headers exist, but this document is not a completed security or compliance audit.

## 16. What has been validated

**Show:** A short validation summary; use the exact figures below.

**Say:**

“We have more than a collection of screens. The project includes automated tests across the interface, data services, account flow, upload contracts, payments, media behavior, moderation, guest state, and feed ranking.

“For this presentation, the current frontend type-check passed and the production build passed. The main test suite ran 381 tests: 380 passed and one failed. The worker suite passed all nine tests.

“The failing test is specifically the sign-in rate-limit expectation: it expected a 429 response and received a 503. That result needs investigation before we claim a completely green release candidate. It does not erase the passing coverage, and it should remain visible in our release work.

“There is also an earlier documented resilience exercise using a synthetic dataset: 250 test users, 5,000 video records, 50,000 comments, and 100,000 likes, alongside follows, saves, history, reports, and subscriptions. That exercise is useful engineering evidence about a populated system.

“Those numbers are test data. They are not customers, creators acquired, organic engagement, or revenue. The current local feed visibly contains mock labels and generated test clips. We should be explicit about that during the demonstration.

“The earlier benchmark showed useful results from edge media delivery, but some latency budgets were still missed. The next meaningful evidence is measurement from the actual Ghanaian device and network conditions we intend to serve.”

**Presenter note:** The 9 November benchmark recorded cached media-range p95 at 2.26 seconds and a session-function p95 of 7.55 seconds in its test environment. These are dated endpoint measurements, not current video-startup results or general user-experience guarantees. The fresh build also emitted a warning about a media JavaScript chunk larger than 500 kB.

## 17. Current stage and the work required for launch

**Show:** Three groups: implemented product, integration work, and launch operations.

**Say:**

“The honest stage description is a substantial implemented application with a demonstration and testing environment, plus identifiable integration and production-hardening work.

“The visible product includes a functioning public feed, search, creator-channel views, account interfaces, social interactions, profile management, upload workflows, moderation tools, advertising controls, and subscription integration code.

“The remaining work is specific. We need to make publishing approval enforceable across every upload path, protect privileged role and moderation fields, isolate private and restricted media at storage and delivery boundaries, complete the payment lifecycle, and complete account erasure.

“We also need to finish recommendation integration and align the privacy language with the newer ranking behavior. Small navigation gaps need attention so that the product’s interfaces match the promises made in its copy.

“On the operational side, we need verified deployment configuration, approved provider accounts, confirmed pricing, a real support channel, moderation ownership, monitoring, and device testing. The proposed dedicated CDN and zero-rated mobile-data partnership remain commercial and infrastructure dependencies until they are actually secured and tested.

“This gives us a concrete next step: a controlled release with explicit acceptance criteria and a defined audience. We should choose the launch content scope and the level of operational readiness deliberately, then release what we can support.”

## 18. Closing: intent, value, and the decisions we need

**Show:** Pulse identity and three priorities: reliable viewing, creator participation, sustainable operation.

**Say:**

“The intent of Pulse is to connect a culturally grounded creator community with a viewing experience that respects practical mobile constraints.

“For viewers, success means finding worthwhile content without unnecessary friction. For creators, it means having a recognizable identity and a path to repeat discovery. For the business, it means learning whether the combination of free viewing, controlled advertising, and affordable ad-free access can sustain the platform.

“The system we have built gives us a foundation for that learning. It covers the core experience and many of the operational capabilities around it. The next phase should be measured by complete user journeys, reliable delivery, clear content governance, and real audience response.

“The decisions I would like us to leave with are the initial launch audience and content scope; the owners and acceptance criteria for the remaining release work; the first fully supported payment route; and the product metrics we will use to judge progress.

“Pulse is ready to be discussed as a working product foundation. Our responsibility now is to turn that foundation into a service whose behavior, operating model, and public promises all agree.”

## Appendix A. Feature inventory and tier comparison

### Tier comparison

| Capability | Guest | Free member | Pro member |
|---|---|---|---|
| Enter and watch public feed | After current 18+ declaration | Yes | Yes |
| Search public videos | Yes | Yes | Yes |
| Open public creator channels | Yes; some data access needs guest validation | Yes | Yes |
| Ad placement opportunity | After every 5 content videos | After every 10 content videos | None |
| Save a clip | Up to 5 local references, 24-hour expiry | Account-backed Saved list | Account-backed Saved list |
| Watch continuity | Up to 50 local progress entries, 24-hour expiry | Local continuity plus account progress/history | Same account continuity |
| Like, comment, reply, follow | Sign-in prompt | Supported | Supported |
| Share a video | Supported | Supported | Supported |
| Submit a video report | Supported without an account | Supported | Supported |
| Upload | Sign-in prompt | Supported unless banned | Supported unless banned |
| Profile customization | Sign-in prompt | Supported | Supported |
| Export data | Account required | Supported for included categories | Supported for included categories |
| Account removal | Not applicable | Application-row deletion flow; full erasure unfinished | Same limitation |
| Primary verified tier distinction | Temporary guest state | Persistent participation, fewer ad slots | Ad-free feed |

### Screens and modules

| Area | What is built or visible | Purpose and qualification |
|---|---|---|
| Startup | Pulse loading treatment and session/feed initialization | Provides startup feedback; startup time remains measurable work. |
| Age entry | Mandatory self-declaration, declined state, local memory, server declaration service | Establishes current 18+ entry policy; not identity-based age assurance. |
| Feed | Snap-scrolling list, pagination, captions, action rail, keyboard browsing | Primary discovery experience. |
| Player | HLS/MP4 paths, mute, play/pause, looping, progress, media fitting | Handles playback across source shapes and resource states. |
| Ranking | Session seed, signals, tail reranking, diversity, SQL candidate ranking, fallback ranking | Implemented foundation with account routing and measurement gaps. |
| Search | Debounced query, full-text RPC, fallback text search, result selection | Intent-based discovery. |
| Creator channel | Profile information, public clips, follow interaction | Turns one clip into creator discovery; no independent channel URL route identified. |
| Authentication | Email/password signup and sign-in, error feedback, sign-out | Current flow supports immediate signup through server handling; phone OTP and social login are not implemented UI options. |
| Profile | Identity, tier, counts, My Videos/Liked/Following/Saved/History | My Videos and Liked need playback wiring for list-to-watch navigation. |
| Edit Profile | Name availability, bio, avatar, three styles of suggested names | Local identity feature with Ghanaian context. |
| Comments | Posting, parent replies, helpful reactions, own deletion, report, temporary author hiding | Conversation and basic participant control. |
| Sharing/options | Native share or clipboard, copy-link actions, save, report reasons | Distributes exact video URLs and exposes secondary actions. |
| Upload | File or direct URL, validation, thumbnail/custom poster, hashtag entry, progress/cancel/retry, visibility | File-transcode publishing does not yet guarantee manual review. |
| Pro | Benefit and price display, Mobile Money/card forms, payment verification interface | Ad-free entitlement is implemented; live provider readiness and Stripe completion are unfinished. |
| Ads | Tier spacing, VAST mediation, skip countdown, sponsor fallback, tracking events | Provider approvals and permitted network origins determine live operation. |
| Settings | Playback options, viewing-insights consent, export, deletion, policy links, admin entry | Some labels overstate current lifecycle guarantees; see Appendix C. |
| Support | Feedback form with category/message/email and FAQ component | Built component exists, but current Contact Support opens email and no navigation action to the internal support view was found. |
| Administration | Video filters/review/metadata/bulk actions, comment removal, user bans | Operational tools exist; privileged field enforcement remains a release gate. |
| Share route | `/watch/<video-id>` metadata and exact-video app entry | Web sharing support; native app deep linking is future work. |
| PWA | Manifest, installable shell, service worker | Application-shell caching; no offline video library. |
| Test tooling | Frontend/edge tests, worker tests, synthetic seeding, platform benchmark scripts | Repeatable engineering checks; synthetic counts are not traction. |

## Appendix B. Developer briefing

### Architecture map

```text
Browser / installed PWA
  React + TypeScript screens
  Virtualized feed + HLS player
  Temporary guest state + account session facade
       |
       +-- Public reads --------------------> Supabase PostgreSQL / RLS
       |
       +-- First-party /api routes ----------> Cloudflare Pages Functions
       |                                       |
       |                                       +-- Auth / account proxy -> Supabase
       |                                       +-- Signed upload -------> Storage
       |                                       +-- Payment proxy -------> Payment verification function
       |                                       |                            -> Moolre / Paystack / Stripe
       |                                       +-- Age tokens ----------> KV where configured
       |                                       +-- Reports / sync / telemetry
       |
       +-- /watch/<id> ----------------------> Share metadata + app entry
       +-- /media/... and media API routes --> Storage / edge delivery

Raw video + queued database record
       -> Node.js worker -> FFprobe / FFmpeg
       -> HLS variants + segments + poster
       -> Storage / optional CDN URLs -> Database status update

Planned delivery partnerships: dedicated CDN and any zero-rating agreement.
These are not inferred to be active merely because configuration hooks exist.
```

### Domain model

| Entity or concept | Responsibility |
|---|---|
| `profiles` | Public identity plus account settings, role, and ban information. Public/privileged field boundaries require care. |
| `videos` | Content metadata, creator association, counters, visibility, workflow state, media locations, category/tags, ranking fields. |
| `likes` | Per-account video engagement. |
| `follows` | Directed relationship from follower to creator. |
| `comments` | Video conversation records, author, and optional parent association. |
| `comment_likes` | Helpful/comment reaction relationships. |
| `saved_videos` | Account-backed private saved references. |
| `video_watch_progress` | Resume position and completion state. |
| `video_viewing_insights` | Optional summarized viewing records, distinct from continuity state. |
| `user_tag_affinities` | Durable topic weights introduced by the recommendation migrations. |
| `subscriptions` | Verified paid entitlement and expiration, with provider/reference information. |
| `reports` | Safety reports, including anonymous reports and comment/user references. |
| `feedback` | Support and product-feedback submissions. |
| Storage objects | Raw uploads, processed media, thumbnails, and avatars; lifecycle and access are separate from database rows. |

### Request boundaries

Public reads and account operations use separate clients. `accountSupabase` targets the same-origin proxy, adds the CSRF header for mutations, and sends first-party credentials. The proxy supplies the server-held user token upstream. Normal client session APIs expose user information without exposing a usable access token.

This is an architectural advantage, but RLS must still protect the correct fields and operations. A database policy allowing a user to update their own row can still permit unintended changes to privileged columns if there are no additional column restrictions or server controls.

The compatibility facade in `src/services/supabase.ts` chooses which client handles a table or function. New RPCs need an explicit routing decision. The personalized feed currently illustrates this risk: SQL contains authenticated-viewer logic, but the facade sends that RPC through the public client.

### Ranking details

- Batch size is ten videos. The client tries `get_personalized_feed` first and falls back to a public table query with client ranking when the function is unavailable.
- A per-tab seed makes ordering variation stable within the session. It is not an account authentication token.
- The latest SQL candidate groups have limits of 60 trending, 50 tag matches, 40 followed-creator clips, 35 recent low-impression clips, and 30 recent fallback clips: **up to 215 candidate IDs before UNION deduplication**. An inline comment says approximately 185; the actual limits sum to 215.
- The server score blends trending and quality scores, follow/topic/category boosts, a recent low-impression boost, and seeded variation. It deprioritizes seen/excluded items in ordering rather than enforcing a universal no-repeat contract.
- Candidate limits bound the scored pool. They do not prove constant-time database execution or full-catalog discoverability. Query plans, indexes, candidate refresh, and pagination exhaustion still matter.
- The client reranks only the tail beginning after the active item and its immediate successor. Creator and category diversity are best-effort and relax if the available pool is too small.
- Session signals include wired likes, saves, and fast skips. The library supports completions; playback currently records completion through continuity and optional insight paths rather than a direct session-ranker callback.
- New migrations add affinity updates and aggregate ranking counters. The worker attempts a ranking-score refresh every five minutes.
- The database’s followed-creator and durable-affinity inputs require authenticated RPC routing to be effective for the current viewer. The fresh unit tests do not establish that live database integration.

### Video pipeline details

| Rendition label | Portrait dimensions | Target video bitrate | Audio bitrate |
|---|---|---|---|
| 240p | 240 × 426 | 250 kbps | 64 kbps |
| 360p | 360 × 640 | 450 kbps | 64 kbps |
| 480p | 480 × 854 | 800 kbps | 96 kbps |
| 720p | 720 × 1280 | 1,200 kbps | 128 kbps |

Landscape counterparts are also configured. The ladder uses H.264/AAC, HLS manifests, approximately two-second media segments, and a WebP poster. These values are encoding targets, not observed average bandwidth or guaranteed playback quality.

The worker includes job claiming, bounded concurrency, a processing heartbeat, temporary-file cleanup, failure states, and optional CDN URL construction. Infrastructure scripts describe an Oracle ARM deployment; this inspection did not establish that a production worker is running there.

The intended moderated workflow is `uploaded -> processing -> pending_review -> published` or `rejected`. The current worker actually completes into `ready` with `is_active: true`. This behavior must be reconciled with the review policy. Restricted assets use a `restricted/` prefix, but still use the worker’s configured bucket; a prefix alone does not make objects private.

### Performance boundaries

The feed virtualizer uses overscan to retain neighboring anchors. Player source attachment and HLS lifetime are managed separately. Describe this as bounded nearby playback resources, not “exactly three DOM video elements.”

Initial HLS setup in Data Saver caps the lowest variant and reduces buffering. Prefetch-to-active transitions reuse an existing HLS instance, so precise buffer and quality behavior across transitions deserves device-level verification. MP4 playback has no automatic alternate rendition unless a different source is supplied.

The production build passed with a 593.99 kB minified HLS-related chunk and approximately 1,242.96 KiB of app-shell precache entries. These are build artifact measurements, not the amount transferred for every visit. Compression, cache state, code loading, and media requests affect real transfer.

## Appendix C. Claims to handle carefully

This is a presentation accuracy checklist based on source evidence and the existing go-live runbook. It is not a new comprehensive security audit.

| Avoid saying | Accurate wording | Evidence or reason |
|---|---|---|
| “Everything is production-ready.” | “A substantial application is implemented; release gates remain.” | Current tests, integration gaps, and go-live runbook. |
| “All 381 tests pass.” | “380 of 381 main tests pass, and all 9 worker tests pass.” | Fresh execution on 14 November 2026. |
| “We have 5,000 creator videos and 250 users.” | “Our documented synthetic test dataset contains 5,000 video records and 250 test users.” | `docs/MOCK_DATA_RESULTS.md`. |
| “All uploads are manually approved.” | “Review tools exist; the file-transcode publication path still needs enforcement.” | Worker sets `ready` and active; feed admits active public `ready` records. |
| “Private means inaccessible to anyone else.” | “Visibility labels and gated delivery work are present; storage isolation remains a release requirement.” | Worker shares a configured bucket; private output follows public-URL construction. |
| “We verify the visitor’s legal age.” | “The current flow records an 18+ self-declaration.” | Affirmative declaration endpoints do not verify identity documents. |
| “Users cannot promote themselves or bypass approval.” | “Role and moderation-field protection need hardening.” | Existing owner-update policies are broader than the intended privileged-field boundary. |
| “Global cards are complete at $0.99.” | “Stripe UI and integration exist; amount and completion handling require correction.” | 1,000 cents sent while 99 cents displayed; unfinished checkout return verification. |
| “Monthly subscription means automatic rebilling.” | “Verified payment currently grants about 30 days of access.” | Entitlement insertion exists; a full recurring billing lifecycle is not demonstrated. |
| “Pro pays creators.” | “Pro monetizes the platform through an ad-free offer.” | No creator payout, revenue allocation, or withdrawal system found. |
| “Pro guarantees priority streaming.” | “Ad-free viewing is the clearly implemented Pro entitlement.” | Marketing copy is broader than the demonstrated delivery controls. |
| “Delete Account erases everything.” | “The current flow deletes application rows and signs out; complete identity/media deletion is unfinished.” | No completed privileged Auth-user deletion route in the inspected flow. |
| “The feed already uses each member’s full follow graph.” | “The SQL supports account inputs; current RPC routing needs correction and verification.” | Personalized RPC goes through the public client. |
| “Viewing summaries are not used by ranking.” | “Consent wording and the new ranking triggers need alignment.” | Latest migration updates ranking counters and affinities from insight records. |
| “There is no tracking.” | “Guest data is minimized and time-limited; first-party events and ad tracking still exist.” | Funnel telemetry and VAST beacons. |
| “Playback is free of data charges.” | “Lower-bandwidth delivery is an engineering goal; zero-rating requires an active, verified partner agreement.” | Simplifyd references are plans/configuration guidance. |
| “Infrastructure costs nothing at scale.” | “The architecture aims to start economically; delivery, storage, moderation, and provider costs grow with use.” | Free tiers and historical pricing are not validated operating economics. |
| “90+ Lighthouse and sub-two-second startup are achieved.” | “Those are documented performance targets awaiting representative verification.” | No fresh Lighthouse/device startup benchmark in this review. |
| “Offline videos are supported.” | “The PWA caches its application shell; offline downloads are outside the implemented scope.” | Service-worker and product behavior. |
| “All profile lists open their videos.” | “Saved, History, Search, and channels support explicit playback navigation; other lists need wiring.” | Current Profile callbacks. |
| “Contact Support opens our in-app support center.” | “The current link opens the configured support email; an internal feedback screen also exists in code.” | `AboutSection` uses `mailto:`; no discovered trigger for `setView('support')`. |

## Appendix D. Recommended demonstration sequence

The sequence below is a rehearsal plan. A demo environment must have suitable test accounts, working media, and the necessary database migrations. Use synthetic or permissioned, presentation-appropriate clips. Do not submit live payments, public uploads, bans, or deletions merely to illustrate a button.

| Step | Action | Point to make |
|---|---|---|
| 1 | Open a fresh guest session. | Pulse identity and the current age declaration. |
| 2 | Enter the app using an eligible presenter’s declaration; play and pause a test clip. | Focused viewing and sound control. |
| 3 | Move to another clip and expand a caption. | Navigation and readable context. |
| 4 | Open a creator avatar or handle. | Discover the creator beyond a single clip. |
| 5 | Return and search a known test term. | Intent-based discovery and exact-video navigation. |
| 6 | Save one clip as a guest. | Temporary value before registration; explain the five-save and 24-hour rules. |
| 7 | Attempt a like or comment as a guest. | Contextual registration prompt. |
| 8 | Switch to a prepared signed-in test account. | Persistent participation and reduced ad frequency. |
| 9 | Open comments; show replies, helpful action, and reporting menu. | Conversation features; cancel any unneeded mutation. |
| 10 | Show Profile, suggested names, Saved, and History. | Identity and continuity. |
| 11 | Open Upload with a prepared harmless clip; stop before submission. | File validation, poster, hashtags, visibility, and review intent. |
| 12 | Show a sponsor placement and the Pro offer. | Advertising rules and commercial model; no live charge. |
| 13 | Switch to a prepared authorized administrator account. | Review, categories, bulk operations, and user controls. |
| 14 | End with architecture, validation, and launch priorities. | Separate demonstrated value from remaining commitments. |

**Demo fallback:** If a live account, provider, or endpoint is unavailable, use the source-backed inventory and prepared screenshots. Explain the unavailable dependency directly rather than presenting an animation or mock payment as a completed transaction.

## Appendix E. Questions you are likely to receive

### What makes this different from an established short-video platform?

“The proposed differentiation is the combination of Ghanaian identity, local creator discovery, attention to low-end mobile conditions, a locally relevant Mobile Money path, and explicit control over advertising placement. We need to validate whether those choices create enough value for users to return. The familiar feed format alone is not a defensible advantage.”

### Is this already a public production service?

“There is an implemented app and documented testing against a hosted environment. This presentation is based on the current local source and local verification. It does not establish that every current change is deployed, that provider accounts are live, or that all release gates have been closed.”

### Does the app use AI?

“The recommendation system inspected here uses explicit scoring rules, topic and creator affinities, engagement signals, and seeded variation. The hashtag and name helpers also have identifiable application logic. We are not claiming a trained recommendation model, AI-generated moderation, or a large-model backend.”

### Can a new creator be discovered without already being popular?

“The ranking SQL includes a recent, low-impression candidate group and an exploration boost. The client adds creator and category diversity. Those are mechanisms intended to create opportunity. Fair exposure and actual new-creator success still need measurement.”

### Can people use the app without giving personal details?

“They can browse public videos as guests after the current age declaration, share clips, report videos, and keep limited temporary saves and progress. Account-based participation requires email/password registration. Guest operation still involves ordinary network requests, first-party telemetry, and potentially ad-provider requests; it is not a claim of complete anonymity across the internet.”

### What is the actual content policy?

“The current app uses an 18+ entry declaration, offers public/private/age-restricted visibility, and includes content-review tools. The final permitted-content policy, its enforcement, and provider compatibility must be agreed before launch. The category and brand language alone do not settle that policy.”

### Can creators earn money today?

“There is no implemented creator payout system in the inspected source. Platform monetization comes from ads and Pro access. Creator revenue share, eligibility, balances, payout verification, and withdrawals would require a separate product and operational design.”

### Why use a PWA first?

“It provides a web-accessible product and an installable experience where supported, with one primary frontend codebase. It lowers distribution friction. It does not provide every native-app capability, and the current implementation does not include native deep linking or an offline video library.”

### How much will it cost to operate?

“The architecture separates relatively light web traffic from expensive media processing and delivery. Costs will depend on delivered video gigabytes, retained source and output media, encoding time, database load, moderation/support work, and payment fees. Older notes contain free-tier assumptions, but we need a current cost model and provider terms before quoting an operating budget.”

### What metrics should we use next?

“For viewing, measure successful starts, startup delay, rebuffering, and session continuation. For community, measure returning viewers, repeat creator discovery, follows, and useful interaction. For operations, measure upload-to-availability time, review turnaround, reports, and failure recovery. For the business, measure ad fill, realized ad yield, paid conversion, renewal, and support/refund burden. Define each event and denominator first.”

### Do view counts represent every person who watched?

“No such guarantee should be made. The current card only calls the persistent view-count RPC for signed-in viewers. Guest behavior and synthetic engagement records also need to be distinguished. Analytics definitions should be settled before counts are used for commercial reporting.”

### What would you prioritize for the next engineering milestone?

“Complete privileged-field protection and review enforcement; isolate private and restricted media; complete one payment route from initiation through reconciliation; finish identity and media deletion; fix the failing test; close recommendation routing and consent inconsistencies; and verify core journeys on the actual release environment and representative phones.”

### What are we asking stakeholders to approve?

“A concrete launch scope, a content position, ownership for the remaining release gates, a first supported payment route, and a measurement plan. This script does not assume an investment amount, headcount request, delivery date, or growth forecast that the team has not supplied.”

## Appendix F. Evidence record and source map

### Fresh verification on 14 November 2026

| Check | Result |
|---|---|
| `npm run typecheck` | Passed. |
| `npm run build` | Passed; large-chunk warning remains. |
| `npm test` | 380 passed, 1 failed; 49 test files, of which 48 passed. |
| `npm --prefix worker test` | 9 passed across 2 files. |
| Browser inspection | Local app loaded a synthetic catalog; age gate, feed controls, branding, and a mobile feed screenshot were inspected. It was not a complete authenticated end-to-end validation. |
| Live payment or publication check | Not performed for this presentation. |
| Fresh Lighthouse, real-phone, or Ghana mobile-network benchmark | Not performed for this presentation. |

The failing test is `src/securityHardening.test.tsx`, “rate limits /api/auth/sign-in after 5 requests per IP.” The assertion expected HTTP 429 and received HTTP 503. The root cause was not diagnosed as part of this presentation-writing task.

The browser also emitted console errors during the local inspection. The visible feed was playing generated test media, but this should not be described as an error-free browser run. A captured mobile feed image is available at `output/playwright/pulse-presentation-feed-mobile.png` and should be labeled **synthetic demonstration content** if shown.

### Source map

Paths below are repository-relative so the document remains portable.

| Topic | Primary source files |
|---|---|
| Identity and audience | `src/config/appIdentity.ts`, `README.md`, `docs/IMPLEMENTATION_DATA.md` |
| App screens and navigation | `src/App.tsx`, `src/components/BottomNav.tsx`, `src/components/SideRail.tsx`, `src/index.css` |
| Feed and controls | `src/components/VideoFeed.tsx`, `src/components/VideoCard.tsx`, `src/components/video-card/` |
| Player and fitting | `src/components/VideoPlayer.tsx`, `src/components/player/useHlsSlotPlayer.ts`, `src/components/player/useMediaFit.ts` |
| Ranking | `src/hooks/useVideos.ts`, `src/services/feedRanker.ts`, `src/components/feed/useFeedDwellTracking.ts`, the two 13 November feed migrations |
| Search and channels | `src/components/search/useVideoSearch.ts`, `src/components/CreatorChannelScreen.tsx`, `src/components/channel/` |
| Comments | `src/components/CommentsSheet.tsx`, `src/components/comments/`, `src/hooks/useComments.ts`, comment-replies migration |
| Guest state and account sync | `src/lib/anonymousState.ts`, `src/services/accountSync.ts`, `functions/api/sync/anonymous.ts` |
| Profile and identity tools | `src/components/ProfileScreen.tsx`, `src/components/profile/`, `src/lib/ghanaianNames.ts` |
| Upload | `src/components/UploadScreen.tsx`, `src/components/upload/useVideoUploadForm.ts`, `src/services/videoUpload.ts`, `src/components/SmartHashtagInput.tsx` |
| Transcoding | `worker/src/queue.ts`, `worker/src/transcoder.ts`, `worker/src/ladder.ts`, `worker/src/storage.ts` |
| Moderation | `src/components/AdminDashboard.tsx`, `src/components/admin/`, `src/services/adminModeration.ts`, publishing/admin migrations |
| Ads | `src/services/exoclick.ts`, `src/services/adMediation.ts`, `src/services/vast.ts`, `src/components/ad/useVastAdSession.ts` |
| Pro and payments | `src/components/ProUpgradeModal.tsx`, `src/components/upgrade/`, `src/services/payments.ts`, `supabase/functions/verifypayment/index.ts` |
| Session and proxy | `src/services/session.ts`, `src/services/supabase.ts`, `src/services/accountSupabase.ts`, `functions/api/auth/`, `functions/api/supabase/` |
| Age and media boundaries | `src/components/MandatoryAgeGate.tsx`, `src/lib/ageConfirmation.ts`, `functions/api/age/`, `functions/api/media/`, `worker/src/storage.ts` |
| Privacy and account data | `src/components/settings/useSettingsState.ts`, `src/components/settings/DataPrivacySection.tsx`, `src/hooks/useVideoProgress.ts`, `src/lib/funnelTelemetry.ts` |
| PWA and video links | `vite.config.ts`, `functions/watch/[videoId].ts`, `functions/media/[[path]].ts` |
| Historical test dataset | `docs/MOCK_DATA_RESULTS.md`, `docs/MOCK_DATA_TESTING.md` |
| Existing release gates | `docs/GO_LIVE_RUNBOOK.md` |

Older README, architecture, user-flow, and production-checklist descriptions conflict with some newer behavior. Where that happened, this script used the current implementation, qualified incomplete integration, and retained historical measurements only with their dates and limits.
