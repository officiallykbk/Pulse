# Navigation: viewer journeys, business rules, and usability

Reviewed 14 November 2026 against the current working checkout. Priority: browsing, creator discovery, search, watching, and saving. Findings come from code, regression tests, and a mobile-sized browser using the existing mock dataset; they are not claims about measured retention or conversion.

## Main finding

The app treated a chosen video as a request to return to the home feed. `handlePlayVideo` replaced the current screen with `home`, while one `previousView` variable tried to represent the return path. That cannot reliably express **For You → creator → video → creator → For You**, especially when the viewer opens another creator or searches from a video.

This is a behavioral problem before it is a menu-layout problem. A viewer should be able to explore without losing where they started.

## Navigation contract

| User intent | Expected behavior | Business purpose |
|---|---|---|
| Browse For You | Use the ranked discovery feed; remember the active video when leaving | Encourage exploration without making viewers restart |
| Open a creator | Show that creator's profile, stats, and public videos | Help viewers decide whether to follow |
| Watch a creator video | Start on the selected clip; subsequent clips come from that creator's list | Respect explicit creator interest |
| Watch a search result | Start on the selected result; keep the query, result order, and scroll position available | Support purposeful discovery |
| Watch Saved or History | Open the selected video and return to the same profile tab | Make retrieval reliable |
| Tap Back | Return one step through the actual journey | Make the next action predictable |
| Tap Feed in main navigation | Return directly to the original For You position | Provide an escape from a long exploration path |
| Save as a guest | Allow access to the existing local saves and history without registration | Deliver the value promised by guest saving |
| Sign in for a gated action | Explain why, retain the current screen, then continue that explicit choice | Reduce abandoned actions; keep comment submission explicit |
| Dismiss a dialog | Back, Escape, and Close dismiss the top dialog before changing screens | Preserve context and provide a predictable exit |
| Finish an upload | Open My Videos with the received upload and its current status | Give creators confidence that the upload was received without implying it is published |

Back and the main navigation have different jobs. The creator's channel belongs to whichever main destination led to it; visiting a creator from Profile should not highlight Feed.

## Implemented in this change

- A navigation module owns each screen visit, its parent, main destination, and current video ID. Browser Back/Forward and in-app Back use browser history.
- Selected videos open in a separate viewer with a visible, labelled return control. Creator, search, liked, saved, and history selections pass their own video list.
- The Feed shortcut restores the original feed position. Restoring a video happens once per visit, after virtual rows are ready, so pagination does not jump back to the originally selected clip.
- Parent list screens stay mounted during child visits, preserving their tab, query, and scroll. Only the active viewer mounts video players. Hidden profile screens suspend library subscriptions; returning refreshes saves and history.
- Tapping the creator's name in their video returns to the existing parent channel instead of adding another copy of that channel to the journey.
- Shared `?channel=<id>` links open the creator. Existing video links, including `/watch/<id>` entry URLs, retain a route back to For You.
- Empty video states retain Back and Search controls.
- Guests can reach their existing local Saved/History lists and Settings from Profile. The five-save limit and 24-hour expiry remain the existing business rules.
- Liked videos and playable uploads now have Watch actions. Uploads that are not ready remain non-playable.
- A shared modal history module coordinates sign-in, upgrade, comments, sharing/reporting, conversion, age confirmation, account deletion, and category dialogs. Back/Escape dismiss the top dialog, focus returns to its trigger, and playback resumes only if the active video was previously playing. Screen changes wait for dialog history to close. The mandatory entry age gate remains mandatory.
- Dialogs use page-level layers so comments cannot cover a nested sign-in button. Feed scrolling and keyboard shortcuts pause while a dialog is open. Browser history stores opaque dialog IDs only; Forward does not replay dismissed forms.
- Sign-in carries an in-memory reason and continuation tied to its originating screen visit. Go Pro continues to the plans dialog; Upload stays at the form; Like, Follow, and Save use duplicate-safe inserts so existing choices are not toggled off. Counters increase only for newly inserted choices. A canceled or failed sign-in does not continue the action.
- Guests can read comments and draft a response. Sign-in opens above the comment sheet, preserves the draft, and returns to the composer without posting. Reply drafts follow the same rule.
- Account requests no longer unmount the journey behind the loading screen. Authentication uses one request through the existing session adapter; email-confirmation sign-ups remain at sign-in until an authenticated session exists.
- The sixth guest save shows the existing explanation first. Only its explicit continuation opens sign-in and completes that save.
- Successful uploads open My Videos immediately, refresh the account library, and show queued/processing/review/published/private/failure status as appropriate. My Videos offers Refresh status. Failed, canceled, or abandoned upload requests do not redirect later.

The main menu remains Feed / Upload / Profile. Adding Search or Saved to that menu is a separate information-architecture choice; the reported bug did not require changing it.

## Remaining findings, in priority order

| Priority | Finding | Recommended next behavior | Evidence |
|---|---|---|---|
| Medium | Search failures and library failures can look like empty results. | Distinguish loading, no matches, unavailable content, and request errors; offer Retry where useful. | `search/useVideoSearch.ts`, `useSavedVideos.ts`, `useWatchHistory.ts` |
| Medium | Ad insertion is based on position inside each video list. Opening another creator or search list starts a different sequence of ad positions. | Decide whether ad frequency should follow actual session viewing across all lists. Preserve the existing skip rules and avoid charging a navigation return as another view. | `VideoFeed.tsx`, `useAdFrequency.ts` |
| Medium | Signed-in Profile puts My Videos before viewer retrieval, and search is only a top-bar icon. | Decide whether a viewer-first menu or a Library destination is warranted after validating the repaired journeys. | `BottomNav.tsx`, `SideRail.tsx`, `ProfileScreen.tsx` |

## Persistence and validation limits

Route identities and active video IDs survive reload in browser history. Playlist data, query results, profile-tab selection, and list scroll are kept in memory while the parent screen remains mounted; a full reload refetches data and may open only the selected clip. The change does not provide offline video storage.

Automated journey coverage includes creator returns, browser Back/Forward, search state retention, shared channel entry, the Feed shortcut, guest library access, and restoration during pagination. Browser checks also verify that the selected clip is physically visible and active, since callback-only tests cannot catch virtual scrolling errors.

The initial navigation pass had 389 passing tests and the one baseline failure below. The follow-up adds coverage for nested modal Back/Escape, StrictMode history, focus restoration, playback pause/resume, canceled sign-in, preserved comment drafts, duplicate-safe continuation, single authentication requests, and uploads abandoned before completion.

A mobile browser run at 390 × 844 verified the creator return journey, nested comment/sign-in dismissal, retained drafts without automatic posting, real video pause/resume, Go Pro continuation after one authentication request, and upload completion in My Videos with a queued status and no Watch action. It also verified guest Like, Follow, and sixth-save continuation, including the updated like count. The browser used isolated mocked API responses and a local video fixture; no production sign-ins, payments, or uploads were performed. Screenshot: `output/playwright/navigation-upload-status.png` (ignored local test output).

The latest full-suite run reported 407 passing tests and the one baseline failure below. After the final playback-transition and email-confirmation fixes, the targeted overlay suite passed all 5 tests and the authentication/navigation suites passed all 48 tests. TypeScript, the final production build, and lint checks on the changed navigation implementation pass.

The baseline checkout had one failing test: `securityHardening.test.tsx` expected sign-in rate limiting to return 429 but received 503. That failure existed before navigation edits. Some seeded avatar URLs are blocked by the local browser's cross-origin response policy; that is separate from the navigation behavior.
