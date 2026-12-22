# SignalDesk: your task list

Last updated November 23, 2026. Tasks are ranked easiest first, and times are rough estimates of your hands-on work, not how long a platform takes to respond.

I can't see the developer portals, so some of these may already be done. Check off anything you've finished, and tell me if a task's status has changed.

Copy-ready answers and screencast scripts for the reviews are in [app-review.md](app-review.md).

## A few minutes each

- [x] **New: reconnect X.** Done November 12. Its connection expires November 12. In Social Accounts, choose PK Works and select **Switch** on the X card.
- [x] **New: test a Facebook Story.** Done November 22: a video Story posted fine. In the Publishing Studio, pick **Facebook Story** and schedule one photo and one short video (under 60 seconds, 9:16). If the video fails, send me the error from the post's panel.
- [x] **New: try the video cover tools on real posts.** Looked good, November 12. On a scheduled video in the calendar, use **Choose a frame**. Also import a CSV that uses media file names and the `cover` column.
- [ ] **New: send the usage export after the November 17 trend scan,** to confirm what a 6-search scan costs.
- [x] **New: delete the old `signaldesk` Anthropic key.** Done November 12; `signaldesk-new` is the only key.

- [x] **Run the database update for hidden dates (December 14). Done December 21**, along with the permission lines that let the browser save it, the planning reminder settings, and the week-ahead switch. Same steps as the December 1 update below. Until it's run, the ✕ on a Coming up date hides it only until the page reloads, and Settings → Setup & health lists a missing column.
- [ ] **New: run the database update for Email.** Same steps as the December 1 update below. Until it's run, the Email page won't load and old unused files aren't cleaned up.
- [x] **Run the database update for notes clients can see. Done December 3.** Same steps as the December 1 update below. It adds the **Show to client** option for notes on posts. Until it's run, notes can't be shown to clients (everything else works).
- [x] **Run the database update for Finalize review.** Done December 2.
- [x] **Run the December 1 database update.** Done December 1. It adds storage limits for when billing is turned on (nothing changes before then) and fixes an ended free trial counting as Pro. Open the [SignalDesk SQL editor](https://supabase.com/dashboard/project/zuckwjjzhrcesrzbfdak/sql/new) (project `zuckwjjzhrcesrzbfdak`), paste all of `supabase/schema.sql`, and click Run. It's safe to run again. Until then, Plan & usage reads storage from the daily count instead of live.
- [x] **New: check the Supabase region.** Done December 2: the database is in East US (Ohio, `us-east-2`), so the server moved from Washington, D.C. (`iad1`) to Cleveland (`cle1`) in `vercel.json`, next to it.
- [ ] **Later, with billing: add a Stripe price for extra storage.** A $5 monthly price named "SignalDesk extra storage (25 GB)", with its ID in Vercel as `STRIPE_PRICE_STORAGE`. Until it's set, Get more storage stays hidden.
- [x] **0. Run the latest database update. Done November 18.** It adds cost and storage measuring for the pricing plan. Open the [SignalDesk SQL editor](https://supabase.com/dashboard/project/zuckwjjzhrcesrzbfdak/sql/new) (project `zuckwjjzhrcesrzbfdak`), paste all of `supabase/schema.sql`, and click Run. It's safe to run again. Until you do, Settings → Setup & health flags two missing tables (`ai_usage` and `media_files`), and Settings → Usage & costs asks for the update. Everything else keeps working.
- [ ] **1. Ask Google to index the home page.** In Search Console, paste `https://socialsignaldesk.com/` into URL Inspection and click Request indexing. Checked November 16: the site is set up correctly (search engines allowed, sitemap lists all four pages, nothing blocks indexing), but no pages show in search yet, so this is still worth doing.
- [ ] **2. Add your name and photo.** Settings → Your account.
- [ ] **3. Add OpenID Connect to LinkedIn app 1.** Add the **Sign In with LinkedIn using OpenID Connect** product. It's self-serve and instant.
- [ ] **4. Replace any Meta, LinkedIn, or Pinterest answers you've already copied.** I corrected them in [app-review.md](app-review.md), including who can use SignalDesk and that blog feeds can schedule posts automatically, so older copies are out of date. Skip this if you haven't copied any.
- [x] **5. Check the first Monday email on November 9.** Arrived ("All good"). It should arrive after 8 AM Eastern. Tell me if it doesn't.
- [ ] **6. Check Google's indexing around November 10.** In Search Console, open Indexing → Pages and look for your four pages. Results can take days to weeks to appear.

## 10 to 30 minutes each

- [ ] **7. Turn on Facebook reach and views.** Add `read_insights` to the Facebook Login for Business configuration, then reconnect both Facebook connections in SignalDesk. Do this before Meta's App Review.
- [ ] **8. Apply for Unsplash production access.** Make sure your Access Key is in Vercel as `UNSPLASH_ACCESS_KEY`. Then search for a photo in the Publishing Studio, attach it, and take a screenshot showing "Photo by [name] on Unsplash" for the application. Demo access allows 50 requests an hour.
- [ ] **9. Create the reviewer login.** Follow "Before you submit" in [app-review.md](app-review.md). The Meta, LinkedIn, and Pinterest reviews all use it.
- [ ] **10. Watch for LinkedIn's reply on app 2 (company Pages).** LinkedIn denied the Community Management API request with "Business verification failed," and you sent a vetting appeal on November 3, 2026. Watch your Gmail and any `pkworks.co` inboxes for a request for documents. Have proof of your business ready, and make sure the business name, address, website, and LinkedIn Page all match.
- [ ] **11. Apply for Pinterest Standard access.** Until it's approved, Pinterest refuses to create live Pins, so scheduled Pins fail, and the website lists Pinterest as coming soon. Tell me when it's approved so I can update the website. The answers are in [app-review.md](app-review.md).
- [ ] **12. Upgrade to Supabase Pro.** Vercel Pro is done (November 17). Supabase didn't accept your card: try another card, or ask Supabase support (Dashboard → Help) for another way to pay. SignalDesk now makes its own daily backups (November 18; walkthrough section 5, Backups), so this is no longer urgent. Pro still adds Supabase's own backups and removes the free plan's limits before launch.

## About an hour each

- [ ] **13. Finish the PK Works campaign test.** Import two or three posts as drafts, send them for approval, open the client link in a private window, click Approve all, and let one post publish on schedule. This is the most useful test on the list, because these features haven't run on real accounts yet.
- [ ] **14. Send a test post to each connected network.** Include an image, a carousel, and an Instagram video.

## Before taking customers

Added November 5, 2026, from the outside review.

- [ ] **A. Test a restore.** Daily backups now run on the free plan (November 18). Download one from Settings → Usage & costs → Backups, and we'll restore it together into a separate, temporary free Supabase project, never the live one, and confirm clients, posts, and connections came back. About an hour. A backup that's never been restored isn't proven.
- [ ] **B. Try one real failure on your own accounts.** About 15 minutes. Revoke SignalDesk's access on one network (in that network's settings, under connected apps), with a post scheduled soon. It should say Reconnect needed; reconnect, then **Retry**, and it should publish once.
  - Covered by automated tests since November 16, so no need to try by hand: a signed-out account is flagged and blocks retry until reconnected, and retry works after reconnecting; a post can't be picked up twice, and one that may already be live asks before retrying; uploads over 50 MB or that aren't images or video are refused by the storage itself; videos a network won't accept are flagged before scheduling.
- [ ] **C. Check that a repeat post keeps its local time across a clock change.** Daylight saving ended November 1, so the next real change is March 14, 2027. Set a weekly repeat that spans it and check its times on the calendar.
- [ ] **D. Confirm that one workspace can't see another's data.** Mostly done: since November 16 an automated test sets up two workspaces (even with the same client ID) and tries to read, change, and delete across them, directly in the database, through 25 server actions, and through uploaded files. All of it is blocked, and it runs with every change. What's left is a 5-minute look on the live site before any paying customer signs up: sign in to a second real workspace with a test client and confirm neither shows the other's clients or posts. Create only this one test account, because of Supabase's email limit.
- [x] **E. Check how the Threads and X test post went out.** Both published directly (November 12). The website now lists them as direct networks. Open the PK Works test post's details and see whether those two were direct posts or reminders. Tell me which, so the docs and the report can say for sure.

## Half a day or more, with waiting

- [ ] **15. Get a lawyer to review the legal pages.** Do this before opening SignalDesk to other people: `/privacy`, `/terms`, `/data-deletion`, and the new `/backups` guide. Ask specifically about keeping a deleted person's name and email in the activity log and post history, and how that fits deletion requests under laws like GDPR and California's. Also ask about sending uploaded documents to Anthropic for campaign plans, since they may include client material, and about client confidentiality when agencies use the automatic planning notes, which admins can now turn off. Check Anthropic's current data-use and retention terms for the API so the privacy policy states them correctly.
- [ ] **16. Complete Meta Business Verification.** It's done for PK Works in Meta's business settings and can take days or longer. Start it before you record anything for App Review.
- [ ] **17a. New: turn on Meta messaging (before recording).** Direct messages in the Social Inbox are built. In the Meta app dashboard:
  1. Add the messaging use cases: **Engage with customers on Messenger from Meta** and the Instagram messaging one (**Manage messaging & content on Instagram**, or similar). The earlier "Invalid Scopes" error came from these use cases being added while the login configuration didn't match, so do step 2 straight after.
  2. In **Facebook Login for Business → Configurations**, add `pages_messaging`, `instagram_manage_messages` and `pages_manage_metadata`, and save.
  3. Under **App roles → Roles**, add your second Facebook account as a **Tester** and accept the invite on that account.
     For Instagram replies, Meta's rule before approval is stricter: the person messaging must have a role on the app **and** a role on the business's Instagram account. Link the personal Instagram you test from to your Facebook account in Meta's **Accounts Center**; that Facebook account is the app admin and manages the PK Works Page. Otherwise Instagram refuses the reply with "outside of allowed window", even minutes after the message. A Facebook Page reply from your own Facebook account is the simpler test.
  4. On the Instagram business accounts: **Settings → Messages and story replies → Message controls → Connected tools → Allow access to messages**.
  5. In SignalDesk, reconnect PK Works' Facebook (Social Accounts → Facebook → Reconnect) and allow the new permissions.
  6. Test it: from the second account, message the PK Works Page and Instagram, then open **Social Inbox → Messages** and reply. Tell me what you see, including any error.
- [ ] **17. Complete Meta App Review.** Needs tasks 7, 9, 16 and 17a. Use each feature once, record the screencast, and paste the answers from [app-review.md](app-review.md). List Anthropic as a service provider.

## Optional: the other four networks

SignalDesk can connect to these directly. Threads and X now publish directly and the website says so; YouTube and TikTok are still advertised as reminders. Tell me when either is ready so I can update the website.

- [x] **18. Threads.** Publishing works for PK Works (November 12). Other people can connect only after Meta's App Review (task 17) and the app going Live (task 22).
- [x] **19. X.** Publishing works (November 12). X connections expire, so reconnect when Social Accounts says to.
- [ ] **20. YouTube.** Needs Google verification of the app and a YouTube API audit. Uploads stay private until the audit passes.
- [ ] **21. TikTok.** Needs the Content Posting API audit and a screen recording. Posts stay private until the audit passes.

## After the approvals come through

- [ ] **22. Switch the Meta app to Live.** Until then, only people with a role on the app can connect.
- [ ] **23. Post one test to each newly approved network,** then check Settings → Setup & health for anything marked ✕.
- [ ] **24. Remove the reviewer account.** Remove it in Settings → Team members, then delete it in Supabase → Authentication → Users, once every review is closed.
- [ ] **25. Remove the old `vercel.app` redirect URLs from each portal.** Wait until every connection has moved to `socialsignaldesk.com`.
