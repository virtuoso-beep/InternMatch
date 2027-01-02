# UI Changelog

Records every page and component changed by the UI redesign. Colours are unchanged in light mode. Dark mode uses a dedicated palette (see DESIGN_SYSTEM.md). No backend code, route, API response or business rule was changed.

## 2026-12-30: Company supervisor profile in two columns

- `HostWorkspace.tsx`: About the company and Slots for interns sit side by side; the heading, contact note and Edit profile stay on top. `HostInterns.tsx` has a `bySemester` setting for the supervisor: one tab per semester (This semester, 2nd Sem 2025–26 …) and one line per intern (name opens the profile). Endorsed students now come after the interns. Coordinator and admin company windows are unchanged. No backend code changed.

## 2026-12-30: Dean Companies page

- `ProgramAnalytics.tsx` (Companies): the three figures have the icon first; the coverage ring is a narrow card with its legend under the ring; Establishments is wider, with the search and the filter on one row. Endorsement letters (`EndorsementWorkspace.tsx`) are paged, 10 to a page, with View on the right. `DonutChartView` has an optional `stacked` setting. No backend code changed.

## 2026-12-30: Company supervisor pages and a bottom menu on phones

- **Phones, every role except admin:** the menu is a bar along the bottom (`BottomMenu` in `ShellChrome.tsx`), the open page in white. Up to five menu lines show; with more (coordinator) the first four show and **More** opens the full menu, which still has Settings. The ☰ button is gone for these roles.
- **Interns** (`AssignedInterns.tsx`): one row per intern (name, program and dates, approved hours bar, status, Hours / Journals / Evaluate), with a banner when interns finished their hours and still need an evaluation. Search and filters show only with more than six interns or while one is in use.
- **Hours and Evaluations** (`MonitoringWorkspace.tsx`): the intern drop-down is now a list on the left ("All approved", "Needs your evaluation", "Submitted, 96%"); the chosen intern opens on the right with a short header and the hours bar. Time logs, approve/reject and the evaluation form are unchanged.
- **Company → Profile** (`HostWorkspace.tsx`): name as the heading, a note when contact details are missing, "About the company" and a "Slots for interns" card (free slots this semester, one line per semester, Add slots, Edit). Coordinator and admin views of companies are unchanged. No backend code changed.

## 2026-12-30: Coordinator Openings: View opens a window

- In Companies → Openings, **View** now opens a window instead of a grey box under the row: status, slots, schedule, dates, year level and cleared-requirements rule, About, What the student will do, Qualifications and Required skills as chips (`OpportunityWorkspace.tsx`). The old box did not show tasks, qualifications, dates or year level.
- Edit opportunity, Archive, Restore and Delete are in the window footer with the same confirmations and requests; supervisors still see only Edit. No backend code changed.

## 2026-12-30: Student My internship in four tabs

- New `StudentInternship.tsx`. **Overview:** the hours with the finish date, "What to do now", where the student works, in-campus training. **Attendance, Journals, Evaluations** keep their forms and buttons. With several internships (rotation) one is picked at the top right.
- "What to do now" comes from the server's alerts and the student's own records (`lib/internshipTasks.ts`, with unit tests). Send message opens the chat with the coordinator; Write journal opens the form of that week.
- Program, type of work, agreement, average evaluation and formation attendance are under "More details". The weekly table of the old overview is gone: the weeks are in Attendance and Journals.
- `MonitoringWorkspace` is now only for supervisors. No backend code changed.

## 2026-12-30: Student Openings as a list with the details beside it

- New `StudentOpenings.tsx`: search, distance, place and sort in one row; the list on the left; the chosen company on the right with its facts, dates, description and tasks. On a phone a company opens in place of the list. It opens nearest first, with the distance and place of the student's profile.
- **I am interested** sends the same interest as in Suggestions (confirm first, can be withdrawn). **Show on map** opens the map on that company (`/student/map#opening-ID`).
- "Propose a place" is under the list. The listings part of `StudentOverview.tsx` was removed. No backend code changed.

## 2026-12-30: The semester is chosen only on the Dashboard

- One semester button, on the Dashboard of the coordinator, supervisor and dean. Pages that use a semester follow it and show its name as plain text, with "Not current" for another semester. The choice returns to the current semester when the browser is refreshed, as before.
- "All past semesters" is in the same menu. It is for the lists on other pages; the Dashboard then shows the current semester.
- Reports (coordinator), Performance and Distance (Dean) now follow the chosen semester too. "All past semesters" shows every semester on record there. The Dean's Reports overview still compares all semesters.
- Pages that are not about one semester (Companies, Agreements, Map, Import, settings) show no semester.
- Monitoring settings lost its own semester box and follows the Dashboard. The administrator keeps the box. No backend code changed.

## 2026-12-30: The semester button is at the upper right of the page

- It moved out of the top bar: beside the title, or at the end of the tabs on pages that have tabs. It shows "1st Semester" over "AY 2026–2027 · Current". The top bar shows the page name.
- Not shown on Profile, Notifications, Messages and All settings, which have no records of a semester, nor on Monitoring settings, which has its own semester box.

## 2026-12-29: Everything is smaller on computers

- One base size for all pages, at the end of `styles.css`: 14 px from 768 px, 15 px from 1600 px, 16 px on phones as before. Change it there to make everything smaller or larger.
- Sizes written in px (`text-[15px]`, window widths) are now in rem, so they follow the base size. Small text stays at 11 px or more.

## 2026-12-29: Open records (Monitoring, Hours) in tabs

- **Weekly records:** the weeks on the left, the attendance and journal of the chosen week beside them. It opens on the oldest week that waits for the coordinator, else on the newest. A filter appears when some weeks are not approved. Disputed days and sent journals are decided here.
- **Evaluations:** one card for each evaluation (View form, Export PDF), then meetings and company visits.
- **Next steps:** only while the internship is not over. Warnings, what is still needed, Start deployment, Certify hours, End deployment, End as incomplete.
- Evaluations, View details opens the same window on its Evaluations tab.
- New `PlacementRecords.tsx`, `RecordWindow.tsx` (parts shared with the student window) and `lib/internWeeks.ts` (with unit tests). `PlacementMonitoring` is now only for students and supervisors. No backend code changed.

## 2026-12-29: Student window (Students, View) in three tabs

- **Overview:** the internship with hours, supervisor, dates, evaluations and endorsement letter, and what is still missing. **Requirements:** grouped by status, with the health checks and their Mark Cleared / Mark Pending buttons. **Personal details:** contact, skills, certificates, preferred places.
- One semester at a time, picked at the top; it opens on the semester of the row that was clicked.
- A student with several companies in one semester (rotation) sees the total hours; the other companies are lines that open.
- New window size `record` and `header` parts in `ui.tsx`. No backend code changed.

## 2026-12-29: Dean, supervisor and student portals follow the coordinator's look

- **Shell:** maroon menu with five lines, tabs for the pages of a line, white top bar. Theme and "Include test data" are in the account menu. The administrator keeps the older look.
- **Menus.** Student: Dashboard, Skills, Companies (Suggestions, Openings, Map), My internship, Requirements. Supervisor: Dashboard, Interns, Hours, Evaluations, Company (Profile, Openings, Agreements). Dean: Dashboard, Approvals (To approve, Final lists), Programs (Performance, Distance), Companies, Reports (Overview, Accreditation, Export data, Audit trail). Addresses did not change.
- **Dashboards:** steps, "What to do next", a short list and shortcuts (`DashboardSteps.tsx`). The old charts are in Programs and Reports. The Dean now sees waiting approvals and lists first. The student's "Getting started" is part of the steps.
- **Semester:** picked in the top bar on the Dean's dashboard and on the supervisor's Interns, Hours, Evaluations and Openings (`followsSemester`). The Interns page can now show past semesters.
- Dashboards and pages made of cards or charts scroll (`SCROLL_PAGES` in AppShell); lists keep their page buttons.
- `CoordinatorChrome.tsx` is now `ShellChrome.tsx`. `GettingStarted.tsx` was removed. No backend code changed.

## 2026-12-29: Coordinator dashboard shows the steps of the semester

- **Semester card:** six steps (Students, Companies, Hours, Evaluations, Requirements, Dean approval) with real figures. Each step opens its page. The Dean step follows the final placement list of the chosen semester.
- **What to do next:** one card for each task, three at first, the rest under "Show all". Every earlier task and link is kept; time logs waiting for the supervisor come last.
- **Shortcuts:** Students, Import from Excel, Companies, Reports.
- Finished students are counted for the chosen semester only; before, the number covered all semesters. In rotation programs evaluations are counted per station.
- The dashboard scrolls when it is taller than the window (`ScreenPages scroll`); the other pages keep their page buttons.
- New colour `--line-done`. No backend code changed.

## 2026-12-29: Side menu opens on hover, as in Gmail

- The ☰ button beside the seal makes the menu small (icons only) or keeps it open. The browser remembers the choice. It replaces "Collapse" at the bottom.
- While the menu is small, resting the mouse on it, or moving into it with the Tab key, opens it over the page. The page does not move. It closes when the mouse or the keyboard leaves.
- Student, coordinator, supervisor and dean portals. Phones keep the drawer. Links and pages did not change.

## 2026-12-29: Coordinator portal follows the approved prototype

- **Shell:** maroon sidebar with Dashboard, Students, Companies, Placement, Monitoring, Reports and Settings; white top bar with one semester picker for every page. Theme and "Include test data" are in the account menu.
- **Pages of a group are tabs**, for example Placement: AI suggestions, To approve, Final list, Sent to the Dean. The administration pages open from Settings.
- **New names:** Student Profiles is Students, Host Establishments is Companies, Agreements (MOA) is Agreements, Opportunities is Openings, Accessibility Map is Map, Recommendations is AI suggestions, Pending Approvals is To approve, Final Placement List is Final list, Dean Approvals is Sent to the Dean, Internship Progress is Hours, Analytics is Reports. Addresses did not change.
- **Lists:** wide search with a Filter button (status tabs and filters are inside), View at the end of the row, other actions under the three dots, number of records and pages at the bottom of the card.
- **AI suggestions:** choose the company from a list; the score is in the student's review, opened from the name.
- **Import students:** choosing the file uploads it; one step is shown at a time.
- Status colours are green, yellow and red for the coordinator only (see DESIGN_SYSTEM.md).
- The look is switched by `useSimpleLook()` and `[data-look="simple"]`; the other roles keep theirs. No backend code changed.

## 2026-12-29: Coordinator lists start on the first screen, one main button per page

- **Student Profiles:** the students are on the first screen. Empty status tabs are left out (any row of more than six tabs), program is under the name, the semester has a column only when the list mixes several, and the meaning of the statuses opens on request. Withdraw, Remove and the activation link of one student are under the row's "More". "Send activation links" appears once students are ticked.
- **Opportunities:** one row per opening instead of large cards; "View" opens the description, skills, schedule and the Edit, Archive and Delete buttons. Also used by the supervisor and the administrator.
- **Host Establishments:** the Location column is gone; a company without a map location says so. Add host is the main button.
- **Import history** is under "More", next to every Import button.
- **Dean Approvals (coordinator):** the three count cards that repeated the tabs are gone.
- New shared `MoreMenu.tsx`. Frontend only: no route, permission or saved data changed.

## 2026-12-29: Requirements page shows the next step

- One row per student: documents done, what is next, and one button (Review, Upload or View). The one-column-per-document table is gone, so 14 requirements no longer scroll sideways.
- The page opens on "To review", or on All when nothing waits. A name search looks in every group until a tab is chosen.
- A student's name opens the list of their documents with the status of each; a document opens the same window as before.
- The review window stays open after the last document of a student is decided, so "Next to review" moves on to the next student.
- "Manage requirement list" is under "More". Rules, endorsement letters, History and the student's page are unchanged.

## 2026-12-29: Simpler coordinator (program head) dashboard and menu

- The dashboard shows four numbers (students, awaiting placement, active interns, completed) and the tasks that need attention: the first four, then "Show all". It fits one screen on a computer.
- Charts left the dashboard. Weekly hours, distance and skills were already in Analytics; "How well students match" was added there. Analytics covers all semesters, not only the chosen batch.
- When every student of the batch has finished and no task is left, the dashboard says so, with the hours, the evaluations and links to the Final Placement List, Analytics and Student Profiles.
- The menu has a closed "Settings and tools" group: Monitoring Settings, AI Matching Model and the eight administration pages that were links at the bottom of the dashboard.
- No page, address or permission changed. Other roles keep their dashboards and menus.

## 2026-12-29: Hours add up across semesters

- A practicum over two semesters (BSCRIM: 270 + 270 = 540) counts the hours of the student's earlier semesters of the same program. The first semester shows 270 of 540, the second 540 of 540. When the earlier semesters already reached the required hours, a new enrollment starts from zero. Test records never add to real ones.
- Used everywhere hours are compared with the required hours: Internship Progress, the finishing checklist, ending and extending an internship, new placements, the hours plan, rotation, student portal and reports.
- The student history window shows the total, for example "540 of 540 hours in total, with 270 from the earlier semester".
- New: `EarlierHours.php` and `EarlierHoursTest.php`.

## 2026-12-29: Internship Progress and Pending Approvals with fewer steps

- **Internship Progress** lists each student once and shows the **next step** and who does it (You, Supervisor, Student, Dean). Earlier placements and stations are under "See all placements", each with its own records.
- **Start ready students** and **Complete ready students** act on everyone who is ready, after the coordinator ticks the names. Each student is checked again when saved; anyone who cannot proceed is skipped with the reason. Completing certifies the hours and ends the internship together, or changes nothing.
- **Remind supervisors** sends one notification a day to each supervisor with attendance to approve or evaluations to submit. Nothing is sent unless the button is pressed.
- Programs with station rotation open the timetable and the Monday formation with the **Rotation and formation** button, so the students come first.
- The records window shows a finishing checklist: hours, attendance, documents, supervisor's evaluation, student's evaluation.
- **Pending Approvals:** "Approve selected" takes every ready student with a company, including companies marked Suitable, with one start date for all. After approving, the next step points to the Final Placement List. An empty batch says "No students in this batch yet" with a link to add them.
- New: `InternshipSteps.php`, `InternshipProgressController.php`, `InternshipProgress.tsx`, `BulkActions.tsx`, `GET /internship-progress`, `POST /internship-progress/remind-supervisors`, `POST /placements/{id}/finish`. `CoordinatorMonitoring.tsx` is now `CoordinatorEvaluations.tsx` (evaluations only). No database change.

## 2026-12-29: Final Placement List made by the system

- The list fills itself from the approved placements. The coordinator checks it and presses **Send to Dean**; the PDF is made automatically. A signed copy can still be attached.
- **Not ready** names students with no company, companies with no agreement for the internship dates, and companies with more students than slots. It is a reminder and does not block sending. The Dean sees the same notes.
- After approval, only students on the approved list, at the same company, can start. Added, moved or removed students are sent as **changes** for the Dean to approve. New dates or a new supervisor at the same company need no new approval.
- A batch whose internships have all ended says "For records: internship already finished".
- The student table is on the first screen. A rotation student is one row, with the stations in a box.
- Lists sent earlier as a file only are unchanged, and once approved they still count for the whole batch.
- New: `FinalPlacementList.php` (service), `PlacementListTables.tsx`, `GET /placement-lists/{id}/students`, and four empty-by-default columns on `placement_list_submissions`.

## 2026-12-29: Simpler AI Matching Model page

- The maroon scorecard (big number, dots, legend, warning box) is now one sentence with the guessing comparison, above the tabs in the same card.
- Precision, recall and F1 are only in the Accuracy tab, beside similarity alone. The four coloured boxes there are a plain list.

## 2026-12-29: One colour, maroon

- Green, amber, gold and blue are replaced by shades of maroon on every page, in light and dark mode, including the management panel.
- Badges: deep maroon on light maroon for good or finished, rose for waiting, white on solid maroon for problems. Charts: the deeper, the more complete. Labels are unchanged.
- Accessibility Map: maroon that gets lighter with distance. Rotation timetable: one shade of maroon per platoon.
- Dark mode: buttons stay maroon with white text, and the shade behind pop-up boxes is dark (it was white).
- Kept: the university seal, and the paper forms and signatures (white paper, blue ink).

## 2026-12-29: Recommendations page

- One screen: companies on the left, the students who fit the chosen company on the right, with their score, skills and quick answers. On a phone, tapping a company opens its students.
- Suggested students first, or All. The full review (with Unsure and earlier reviews) opens from the student's name.
- Removed from the page: the review-progress card, the green notice bar and the long explanations. The score help tip stays.
- The judging box shows 10 students per page instead of 5, so there are half as many Next clicks. Answers are still sent five at a time.
- `GET /recommendation-reviews` also accepts `overview=1`, `opportunity_id` and `program_term_id`. Ranking and saved data are unchanged.
- New: `RecommendationsPage.tsx`, `RecommendationDialogs.tsx`. Removed: `RankingSummary.tsx`.

## 2026-12-29: Faster loading

- Port 8080 now serves the built app instead of the development server: about 80 files per page instead of 230. After a frontend change, run `docker compose restart frontend`; `FRONTEND_MODE=dev` brings live reload back. (`docker-compose.yml`, `frontend/serve-local.mjs`)
- Judging box: a long batch is saved three pages at a time instead of one. The server still takes at most 5 answers per request. (`JudgeStudents` in `CoordinatorRecords.tsx`)

## 2026-12-29: AI Matching Model page

- **Main result:** one dot per student, showing how many the AI finds in its first 3 suggestions and how many guessing would find, with precision, recall and F1-score. It says so when the AI is no better than guessing.
- **Details in tabs** (one after another on a phone): how it picks (the curve), accuracy (right, wrong, missed and left out, beside similarity alone), suggestions (what the AI looks at, companies most often in the first 3), stations (BSCRIM) and training (what it learns from, past trainings).
- The example curve shown before a first training was removed. Without a model, the page says why and how far the first training is.
- `GET /api/v1/matching-model` also returns `looks_at`, `history`, `suggestions` and the counts behind the scores. It only reads stored results; no model was trained again. Coordinators still get their own program only. (`RecommendationLearning.php`, `AiMatchingModel.tsx`, `MatchingCurve.tsx`)

## 2026-12-29: One screen per page, and the new Accessibility Map

- **Computer and tablet:** no page scrolls. What does not fit is on the next page: "Showing 1–6 of 42 students", Previous, "Page 1 of 7", Next. Every list uses this same pager, and shows as many rows as the window has room for. Page Up and Page Down also turn the page. (`ScreenPages.tsx`, `useFitRows.ts`, `PagerRow` in `ui.tsx`)
- **Phone (under 768 px):** pages scroll down, with no Previous or Next. Lists load more by themselves near the end, wide tables become one card per row, filter tabs swipe sideways, and an arrow goes back to the top. (`listApi` in `lib/api.ts`, `useTableCards.ts`)
- **Accessibility Map:** one map with one panel. Companies open in place in the list with their students. Companies close together are grouped, the 5 km and 10 km rings are drawn around a saved home, and on a phone the panel is a sheet that is pulled up over the map. The same data and rights as before. (`AccessibilityMap.tsx`, `MapCanvas.tsx`)
- Student names in the map's labels are now plain text (they were inserted as HTML before).
- The administration pages (`/manage`) use the same pager.

## Foundation (design system)

| File | Change |
|---|---|
| `frontend/package.json`, `package-lock.json` | Added `recharts` 3.10.1 (charts). Approved by the project owner. |
| `frontend/src/styles.css` | Added loading shimmer, reduced-motion rule, dialog sizing cap, header tokens, and the dark-mode palette. Light-mode colour values are unchanged. |
| `frontend/src/lib/theme.ts` | New. Light, dark or match-device preference, stored per browser and applied before first paint. |
| `frontend/src/lib/status.ts` | New. One status-to-colour mapping shared by badges and charts (the existing rules). |
| `frontend/src/routes/__root.tsx` | Applies the saved theme before first paint. |
| `frontend/src/components/im/ui.tsx` | `Modal`, `ConfirmDialog`, `Button` danger variant and small size, status badge with a dot, form inputs, tables; every existing export and prop kept. |
| `frontend/src/components/im/ds.tsx` | New. `Skeleton`, `LoadingBlock`, `EmptyState`, `ErrorState`, `SectionHeading`, `KpiCard`, `ActionList`, `IconButton`. |
| `frontend/src/components/im/charts.tsx` | New. Bar, stacked bar, line and donut charts on Recharts, with a data table for screen readers. |
| `frontend/src/components/im/AppShell.tsx` | Rebuilt: icon navigation that collapses to an icon strip and becomes a drawer on phones, breadcrumb, theme menu, chat button, notifications with unread count, account menu, skip link. |
| `docs/UI_AUDIT.md`, `docs/DESIGN_SYSTEM.md` | New. |

## Practicum Coordinator

| File | Change |
|---|---|
| `components/im/CoordinatorDashboard.tsx` | New dashboard: needs-attention list, key numbers, placement status donut, distance bars, skills in demand, host agreements table. Uses only `/dashboard` and `/program-analytics`. |
| `pages/coordinator.tsx` | Dashboard route uses the new component. |
| `components/im/CoordinatorAnalytics.tsx` | Rebuilt with charts: placement and completion rate, average evaluation, median distance, missing coordinates; outcomes by program, placements by distance band, skills requested by open opportunities. Same `/program-analytics` data; keeps the synthetic-data switch and the report snapshots below. |
| Other coordinator pages (recommendations, approvals, student profiles, hosts, agreements, opportunities, progress, requirements, evaluations, monitoring settings, map, inbox) | Hard-coded light-only colours replaced by theme colours so they work in light and dark: account and agreement status text, import errors and warnings, programs panel, progress bars. No behaviour change. Not viewed in a browser (only real coordinator accounts exist); verified by type-check, lint and build only. |

## Student

| File | Change |
|---|---|
| `components/im/StudentDashboard.tsx` | Rebuilt. Needs-attention list (monitoring flags, returned documents, items still to submit, approved placement), certified hours with progress bar, required-items donut, requirement checklist, top recommendations. Falls back to the student's latest own placement (from `/placements`) when there is no current placement, so a completed internship shows its hours and host. |
| `components/im/ChatWorkspace.tsx` | Theme colours instead of light-only colours; chat availability now asks for confirmation in the shared confirmation dialog instead of the browser's built-in box. |
| `components/im/RequirementWorkspace.tsx` | Status badges use the shared badge (same status colours); table header no longer all capitals. |
| `components/im/ProfileEditor.tsx` | Theme colours for messages; labels in normal case; fixed a 13 px sideways overflow at phone width. |
| `components/im/StudentCompetencies.tsx` | Skills with no level now show "Not rated" instead of a bare percent sign and an empty bar. |
| `components/im/MonitoringWorkspace.tsx`, `AccessibilityMap.tsx` | Theme colours for progress track and map background; labels no longer all capitals. |
| All components using white text on the brand colour (11 places) | Use the brand foreground token, so text stays readable in dark mode. |
| `AppShell.tsx` | Breadcrumb names pages reached from the account menu ("My profile", "Notifications") instead of "Page". |

## Host establishment supervisor

| File | Change |
|---|---|
| `components/im/SupervisorDashboard.tsx` | New dashboard: needs-attention list (time logs awaiting verification, no evaluations yet on active placements), five key numbers, placement status donut, table of the most recent assigned interns. Uses `GET /dashboard` and `GET /placements`, both already limited to the supervisor's own interns. |
| `pages/supervisor.tsx` | Dashboard route uses the new component. |
| Other supervisor pages (assigned interns, attendance, evaluations, company profile, opportunities, agreements) | Restyled through the shared components and theme colours; no behaviour change. Checked at 1440 and 375 px in dark mode: no console errors, no sideways overflow. |

## Dean (program chair)

| File | Change |
|---|---|
| `components/im/DeanDashboard.tsx` | New executive dashboard: program filter and synthetic-data switch, needs-attention list (agreements expiring within 90 days, active hosts with no current agreement, placements missing coordinates), six key numbers, placement and completion rate by program, placement status donut, distance bands, and the latest approved reports. Uses `GET /dashboard`, `GET /program-analytics` and `GET /reports`, all limited to the dean's programs and approved reports. |
| `components/im/ProgramAnalytics.tsx` | Rebuilt for Program performance, Host establishments, Placement equity and Analytics: charts with titles, axis labels, legends and exact-value tooltips, key-number cards, searchable host table with status badges, empty and error states. Similarity bands are now shown as raw scores (for example "0.90 to 1.00") instead of percentages, as the specification requires. |
| `components/im/ReportWorkspace.tsx` | Approved dates use the Manila "Nov 19, 2026" format. |
| `pages/dean.tsx` | Dashboard route uses the new component. |
| Accreditation reports, export data, audit trail, notifications, profile | Restyled through shared components; behaviour unchanged. Checked in dark mode at 1440 px: no console errors, no sideways overflow. |

## System administrator and Filament panel

| File | Change |
|---|---|
| `backend/resources/views/filament/pages/admin-reference-shell.blade.php` | Rebuilt the administration shell to match the portal: persistent icon sidebar with grouped navigation, breadcrumb header, Light / Dark / Match device menu (remembered per browser), notifications link, account menu, drawer on phones, skip link, Public Sans. Same links, groups, sign-out form and embedded workspace as before. View file only. |
| `backend/app/Providers/Filament/ManagementPanelProvider.php` | Styling only: UM maroon primary colour palette, Public Sans font, UMTC seal as the panel logo and favicon, and a stylesheet hook. No routes, permissions or navigation logic changed. |
| `backend/resources/views/filament/brand.blade.php`, `backend/public/css/manage-theme.css` | New. Panel logo block; page background, card and button radius, reduced motion. No build step or new package. |
| `backend/resources/views/admin/workspace.blade.php`, `frontend/src/admin-entry.tsx` | The embedded workspace applies the saved theme before first paint and follows changes made in the shell immediately. |
| `frontend/src/components/im/AdminOverview.tsx` | New overview: needs-attention list (programs without a coordinator, no open academic term), six key numbers, accounts by role, placement status, programs, recent activity and chat status. Uses `/admin/overview` and the system-wide `/dashboard`. |
| `frontend/src/components/im/AdminWorkspace.tsx`, `pages/admin.tsx` | Old overview removed from this file; `AdminLink` exported for reuse. |
| Other administrator pages (accounts, import, hosts, opportunities, agreements, programs, audit, backup, settings) | Restyled through shared components inside the embedded workspace; no behaviour change. |

## Across the app

| Change | Detail |
|---|---|
| All-capitals labels removed | 24 class lists in 13 files (tables, field labels, form labels) no longer force capitals. |
| Table minimum width | Shared table minimum width reduced from 640 to 520 px so it fits side-by-side cards. |
| Bar charts | Switch to horizontal bars automatically when there are four or more long category labels, so labels do not overlap on phones. |
| Donut legends | Labels wrap instead of being cut off. |
| Status colours | "Expired" and "terminated" now use the problem (maroon) badge instead of plain grey. |

## Emojis removed

None were present in the application, frontend code, backend code, Filament resources or seed data. Removed from documentation:

| File | Removed |
|---|---|
| `docs/IMPLEMENTATION_AUDIT.md` | 35 coloured-circle status markers (blue, red, yellow) before "In Progress", "Blocked" and "Needs Review"; the words were kept. Two check-mark symbols and one blue circle in running text replaced by "complete" and "in progress". |
| `docs/INTERNMATCH_DEVELOPMENT_CHECKLIST.md` | Three menu and close glyphs in a UI note replaced by words. |
| Not changed | `docs/legacy/blade-ui/.../final-report.blade.php` contains one text check mark (U+2713). It is a legacy view that is not served. |


## Modals

Every modal and dialog now uses one shared system in `frontend/src/components/im/ui.tsx` (`Modal`, `ViewModal`, `ConfirmDialog`, `FormModal`, with `FormField`, `FormSection`, `FormGrid`). The three earlier implementations (`ActionDialog`, `AdminFormDialog` and a hand-built overlay in `AccountRegistry.tsx`) and the native `<dialog>` copies were removed. This is a presentation change only: the same API calls, permissions, fields, defaults and validation as before.

### Behaviour common to all modals

- Sizes: small 400 px, medium 560 px, large 880 px. At 375 px every size becomes a full-screen sheet with a fixed header and footer and a scrolling body.
- Header with the title, an optional one-line description and a close button. Footer with actions on the right: primary last, Cancel beside it, destructive actions in red.
- Forms: labels above fields, required fields marked, helper text, section headings, two columns on wider screens only for short fields.
- Server validation (Laravel 422) is shown under each field and the first invalid field receives focus. Errors that do not belong to a field appear in a short summary at the top. The modal stays open and keeps the input.
- Saving disables the submit button and shows a loading label. On success the modal closes, a toast confirms it (the existing sonner library) and the data refreshes without a page reload.
- Esc and the close button ask "Discard changes?" when the form was edited. Clicking the backdrop closes only view and confirmation modals.
- Focus moves into the modal, stays inside it, and returns to the button that opened it. Motion respects reduced-motion settings.
- Titles and buttons are in sentence case and name the item ("Edit MOA for Acme Corp", "Add opportunity"). Buttons use an icon instead of a "+" character.

### Modals changed

| Modal | Where | Role | Size |
|---|---|---|---|
| Add academic term | Administration, Academic terms | Admin | Medium |
| Add host establishment | Host establishments | Admin, coordinator, supervisor | Medium |
| Add MOA, Edit MOA for (host) | Agreements | Admin, coordinator, supervisor | Medium |
| Add opportunity, Edit opportunity | Opportunities | Admin, coordinator, supervisor | Large |
| Add user, Add student | User accounts, Students | Admin | Medium |
| Add competency, Edit competency, Remove competency | My competencies | Student | Small and medium |
| Upload document | Requirements | Student | Medium |
| Requirement details and revision history | Requirements | Student, coordinator | Medium (view) |
| Opportunity details | Student overview | Student | Medium (view) |
| Recommendation details | My recommendations | Student | Medium (view) |
| Review placement | Pending approvals | Coordinator | Medium |
| Academic review | Pending approvals | Coordinator | Small |
| Review recommendation | Recommendations | Coordinator | Large |
| Student profile and history | Students | Coordinator | Large (view) |
| Regenerate recommendation batch | Recommendation batches | Coordinator | Medium |
| Certify pending hours | Monitoring | Supervisor | Medium |
| Disable chat | Chat availability | Admin | Small (already shared) |
| Withdraw enrollment | Filament, Students | Admin | Filament modal; now names the student, program and term |

### Inline forms that became modals

| Form | Admin | Coordinator | Supervisor |
|---|---|---|---|
| Add host | Was already a modal | Was inline, now a modal | Not available to this role |
| Add and edit MOA | Was already a modal | Was inline, now a modal | Was inline, now a modal |
| Add and edit opportunity | Was already a modal | Was inline, now a modal | Was inline, now a modal |

Role differences were kept exactly as they were. The supervisor can only save an MOA with the status "draft"; only the administrator sees the institution-wide coverage option. No role gained a field or an action.

### Not changed

The coordinator-only Filament actions that cannot be reached from the administration panel were left alone. Filament create and edit screens are full pages, not modals.

### Second pass: every action that needs a prompt

Shared helpers in `frontend/src/components/im/actions.tsx`: `ConfirmButton` (opener and confirmation modal for an action with no input) and `ReasonButton` (opener and form modal with a required reason, for reject, return and withdraw). Both close on success, show a toast, refresh the page data and keep server errors inside the modal. `formUtils.ts` holds `inputClass`, `FormError` and `toFormError`.

| Role | Page | Action | Now opens |
|---|---|---|---|
| All | Header account menu | Sign out | Confirmation "Sign out?" |
| All | Header account menu, Profile | Change password | Form modal (new endpoint) |
| Admin | Administration shell (Blade) | Sign out | Confirmation "Sign out?" |
| Student | Recommendations | Express interest, Withdraw interest | Confirmation |
| Student | Recommendations | Generate or refresh recommendations | Confirmation |
| Student | Logs | Add time log, Edit time log | Form modal |
| Student | Logs | Correct and resubmit a returned log | Form modal showing the return reason |
| Student | Logs | Add journal, Edit or revise journal | Large form modal showing the return reason |
| Student | Logs | Submit journal | Confirmation |
| Student | Requirements | Record event attendance | Form inside the requirement details modal |
| Student | Profile | Upload photo | Confirmation with preview, file type and size |
| Supervisor | Attendance | Certify hours (one log) | Confirmation |
| Supervisor | Attendance | Return for correction | Form modal, reason required |
| Supervisor | Evaluations | Add evaluation, Edit draft | Large form modal |
| Supervisor | Evaluations | Finalize evaluation | Confirmation |
| Supervisor, coordinator, admin | Company profile, Hosts | Edit profile | Large form modal |
| Supervisor, coordinator, admin | Company profile, Hosts | Set program capacity | Form modal |
| Supervisor, coordinator, admin | Agreements | Upload executed agreement | Form modal with type and size |
| Coordinator, admin | Hosts, Agreements, Opportunities | Archive, Restore, Delete | Confirmation (delete only when never used) |
| Coordinator | Students | Send or re-send activation link | Confirmation |
| Coordinator | Students | Edit enrollment | Form modal (new UI on the existing endpoint) |
| Coordinator | Students | Withdraw | Form modal, reason required (new UI on the existing endpoint) |
| Coordinator | Pending approvals | Create proposal batch | Confirmation |
| Coordinator | Requirements | Start review, Approve | Confirmation |
| Coordinator | Requirements | Return for correction | Form modal, reason required |
| Coordinator | Requirements | Confirm event attendance | Confirmation |
| Coordinator | Requirements | Configure requirement | Form modal |
| Coordinator | Monitoring | Approve journal | Confirmation |
| Coordinator | Monitoring | Return journal | Form modal, reason required |
| Coordinator, admin | Monitoring | Certify hours, End deployment | Confirmation (new endpoints) |
| Coordinator | Monitoring settings | New rubric version, Edit monitoring rules | Large form modals |
| Coordinator | Reports | Generate report, Approve report for dean | Confirmation naming the program, term and type |
| Coordinator | Excel import | Confirm import | Confirmation with row counts |
| Admin | Academic terms | Set active, Deactivate, Archive, Restore, Delete | Confirmation |
| Admin | Users | Manage access (role, status, programs, hosts) | Large modal |
| Admin | Users | Disable, Enable, Send activation link | Confirmation |
| Admin | Programs | Edit requirements | Form modal |
| Admin | Programs, academic setup | Create academic term, Enroll student | Form modals |
| Admin | Chat availability | Enable chat (disable was already a confirmation) | Confirmation |

Kept as they are, by decision: report exports stay direct download links, admin settings stay inline, Filament create and edit stay full pages, and the coordinator-only Filament screens (Allocations, Recommendations, Reports) are unchanged.

Backend added for this pass (each with feature tests): archive, restore and delete for hosts, MOAs, opportunities and academic terms; certify hours and end deployment; the stored reason on returned journals; password change for every role.

Also added in this pass: Start deployment (coordinator), which moves an approved placement to active so time logs can begin.

## Page load performance

Measured on the local Docker stack (PHP built-in server with 4 workers) with the current synthetic data. Target: list pages under 2 seconds.

| Page | Cause | Fix | Before | After |
|---|---|---|---|---|
| Coordinator Requirements | One request per enrollment (about 204 requests in sequence) | `GET /api/v1/requirement-tracking`: one paged request (20 per page) with requirements, submissions, attendance and a scope-wide summary | about 2 minutes | 1.4 s, 13 to 17 queries |
| Pending approvals | `PlacementReadiness` ran 6 queries per student (632 for 102 students) | `reasonsForMany()` loads requirements, submissions, attendance and placements once | 3.5 s page, 632 queries | 1.4 s page, 19 queries |
| Coordinator dashboard | Unmet requirements checked per waiting student | `unmetRequirementsForMany()` | grew with students | 16 queries, fixed |
| Internship Progress, Evaluations, Assigned Interns | One request per placement for progress and evaluations | `GET /placements?include=progress,evaluations` | 20 requests | 8 requests, 1.6 s |
| Chat inbox | Placement and supervisor loaded per conversation | Eager loading | 122 queries | 13 queries |

Tests that fail if the query count grows with the number of records: `RequirementTrackingTest`, `PlacementListPerformanceTest`, `AllocationListPerformanceTest`.

The first visit to a page after the frontend container starts can take longer while the Vite dev server compiles modules; this does not happen in the production build. Duplicate requests visible in development come from React StrictMode.

## Pending approvals layout

The page listed every student as a tall card, and the eligibility section showed all 100 students of a cohort at once, each with up to three full sentences of reasons.

- Proposals and eligibility are compact rows, 15 per page, with Previous and Next.
- Status tabs and search sit on one line above the proposals.
- Reasons that apply to every student in the program and term are shown once in a notice instead of on every row.
- Remaining reasons are short labels (for example "Already placed"); the full sentence is the tooltip and is read by screen readers.
- Eligibility filters with counts: All, Ready, Program-wide items only, and one per reason.
- Decided proposals open a "View decision" details modal.

## Landing page and sign-in

Landing page redesigned in an editorial direction ("The Gazette"): full-screen hero, numbered sections with fine rules, alternating split layouts, one maroon colour block, a photo mosaic and a maroon closing band. Components live in `src/components/landing/`; copy and photo slots in `landing/content.ts`.

- Colours: existing tokens only (`--header`, `--warn`, `--brand-foreground`, neutrals). Two shades of the existing gold were added for small text that meets AA contrast: `--warn-ink` (light surfaces) and `--warn-light` (maroon surfaces).
- Fonts: Public Sans stays for body text; Newsreader (self-hosted, `@fontsource-variable/newsreader`) is the display serif.
- Photos: seven UM Tagum College photographs supplied by the project team, in `public/images/campus/` as WebP and JPEG at their original size (about 550 to 680 px wide; AVIF was not produced). They were taken from public posts, several carry "The Collegium" watermark, and the footer credits them; permission and credit still need confirming, and full-resolution originals should replace them. A slot without a photo shows a sized "Photo: ..." placeholder. `src/assets/hero-interns.jpg` is no longer used by the landing page because it does not appear to be a real campus photograph.
- Motion: Ken Burns zoom on the hero photo, staggered reveals on scroll, light parallax; all off with reduced motion.

Sign-in page: same layout, copy and colours, refined spacing and states.

- Lucide icons, 48 px inputs, focus and press transitions, fade-in on load.
- zod validation that mirrors `LoginRequest`, with inline field errors.
- States: signing in (spinner), invalid credentials (generic message plus "If you received an activation email, use its link first."), too many attempts (countdown from `retry_after`), server unreachable (retry), session expired.
- "Forgot password?" explains that the administrator resets passwords (no self-service reset exists).
- The page a signed-out person tried to open is restored after sign-in, only inside their own portal (`signInDestination`, unit-tested with `npm run test:unit`).
- Backend: the 429 response is `{message, retry_after}` with `Retry-After`, for both the per-email and the per-IP limit; session cookies default to Secure when `APP_ENV=production`.

## Missing features completed (2026-11-22)

- **Logistic Regression reranking, wired end to end.** Laravel calls the AI service's `/recommendations/ml` (setting `MATCHING_RERANKER=auto|off`). The service ranks by suitability probability only when a model card shows the model passed the F1 threshold, matches the files on disk (SHA-256) and was built without synthetic labels; otherwise it returns cosine order and the reason. Each recommendation stores `ranking_method`, and with the model active also the probability and model identity. A "Ranking method" panel on the coordinator's Recommendations page and the admin System Settings shows which method is active, why, and how many coordinator judgments exist. Fixed in the pipeline: missing distances are filled with the training median at ranking time (previously 0), and a failed evaluation removes any earlier passing card. Training still needs real approved judgments (4 exist).
- **Password reset by e-mail.** "Forgot password?" opens `/forgot-password`; the answer is the same for every address; only active accounts get a single-use link valid 60 minutes; `/reset-password` applies the activation password rules with a live checklist, signs out other sessions and is audited. Requests are rate-limited per address.
- **Weekly activity charts** (coordinator Analytics, dean Analytics): certified hours, time logs and interns logging per week for the last 16 weeks. Similarity bands are now labelled as raw scores (0.90 to 1.00) at the source.
- **Production frontend.** The build now targets a Node server (`node .output/server/index.mjs`) to match `docker-compose.production.yml`; previously the compose file served a `dist` folder the build never produced. Production Nginx now also compresses `text/javascript` (the main bundle was sent uncompressed). Public Sans is self-hosted, the 868 KB seal is replaced by 11 KB copies, and the landing page preloads its display font. Production-build Lighthouse (through gzip): sign-in 94 mobile / 100 desktop, landing 84 mobile / 99 desktop; accessibility and SEO 100.
- **Smaller fixes:** landing page hides the page scrollbar over the hero; Edge's duplicate password-reveal button is hidden; maps use darkened tiles in dark mode; supervisor Attendance & Hours pages 20 logs at a time.

## Recommendation learning, revised to the documented rule (2026-11-22)

Follows spec §9 and Development Guide Phase 9; replaces the earlier F1 0.70 random-split gate.

- **Eligibility (spec §6) is unchanged and verified:** only opportunities that pass the eligibility check (published, valid agreement covering the program, remaining capacity) are sent for ranking. A regression test proves expired agreements, full and closed opportunities never get a score. The institution-wide agreement option is removed (spec §5: every agreement lists its programs).
- **Model:** one shared Logistic Regression with three features: similarity score, straight-line distance and program. Agreement status and capacity are hard constraints, not features.
- **Rule:** train only with at least 30 suitable and 30 not-suitable approved coordinator judgments on real students (latest judgment per pair; uncertain excluded). Evaluate with leave-one-student-out; report accuracy, precision, recall and F1, overall and per program. Install only if the model's F1 is better than similarity alone and every program has both labels. Otherwise the current model stays.
- **Fallback evaluation:** Precision@3, Recall@3 and NDCG@3 for the current ranking against keyword overlap and distance only, shown under Technical details ("Not enough judgments yet" until a student has both labels).
- **One action:** the administrator's "Update recommendations" button (confirmation modal) and `php artisan ml:retrain` run the same check, train, evaluate and atomic install with reload (no image rebuild or restart). Every run is kept in `ranker_runs` (date, judgments used, result). Coordinators see live counts for their own programs, read only.
- **Test data:** synthetic labels can be used when `ML_ALLOW_SYNTHETIC_MODEL=1` (set locally and, since 2026-11-22, in `docker-compose.production.yml`); they never count toward the real 30/30 rule, a test run uses every labelled synthetic record that can be scored, and screens show the test-mode line while such a model ranks. Test rows are scored with the system's own similarity (E5 cosine of the stored embeddings), distance (profile to host) and keyword overlap; the source file's `skill_match_score` is a different 0 to 1 measure and is not used, because training on it made the model rank real students almost entirely by distance.
- **Run on all synthetic labels (local, 2026-11-23):** 432 of 532 labelled records could be scored (100 point to opportunities that were not imported). Leave-one-student-out F1 0.531 against 0.455 for similarity alone, so the model was installed. On the 30 real recommendation lists its order equals distance-only order in 28: measured the system's way, similarity barely separates the synthetic labels (0.827 suitable against 0.824 not suitable) while distance does (4.2 km against 6.4 km).
- **Wording:** no technical terms on normal screens. Admin card "Recommendation learning"; ranking line "Ranked by skills match and distance" (or "... and past coordinator judgments"); similarity score with a plain help tip; student page intro; landing page matching section in plain words. "Synthetic" reads "test data" on all screens and exports (reports saved earlier are relabelled when shown or exported; stored content is unchanged). Monitoring "thresholds" read "alert levels".
- **Live check (local):** real judgments 1 suitable, 0 not suitable, so "not enough judgments". A practice run on 30/30 test labels was evaluated (17 students) and not installed: model F1 0.765 was not better than similarity alone (0.787).

## Reviewing requirements with a preview (2026-11-25)

- **Review dialog** (click a document status on Requirements tracking): extra-large dialog with the file **previewed on the left** and status, revisions and actions on the right, so coordinators no longer download files to check them. PDF and images show as they are (`?inline=1` on the existing document link, PDF/PNG/JPEG only, same access check). Word (.docx) files show **as they look** (pages, fonts, tables, pictures) with the `docx-preview` library (0.4.1, pinned, loaded only when a Word file is opened; approved 2026-11-25). If a file cannot be drawn, its text is shown instead (`?preview=text`, read from the file's XML on the server). Download stays available. Other types: Download only.
- **Actions in one place:** Approve in one click; Return for correction with the reason typed in the dialog (required); "Mark as under review" for a long check. After a decision the dialog **stays on the document** and shows the new status and a confirmation; it moves on only when the coordinator clicks "Next to review (N waiting)" (highlighted after a decision). Earlier revisions can be previewed from the list.
- **Endorsement letter from the Requirements page:** the student's "Endorsement Letter" cell now offers "Upload endorsement letter for <company>" (the same form as on the host's page, everyone placed there pre-checked). Students without an approved placement are told to wait for it.
- Tests: inline PDF, Word text preview and access checks in `RequirementWorkflowTest`.

## Coordinator Requirements page: one row per student (2026-11-25)

The page stacked one large card per student with every document and its buttons (about 700 px per student, two screens for a single student). Now:

- **One table, one row per student:** a column per requirement, each cell a plain status (Approved, To review, Missing, Returned, Completed, Not yet submitted), plus "Done: 3 of 6". Clicking a status opens a dialog with the revisions, the file, and Start review, Approve or Return for correction (event attendance is confirmed there too; the endorsement letter cell explains it is uploaded on the host's page). The table updates after each action.
- **Filters:** All, Needs review, Missing, Complete, with counts for the page; the student search and test-data switch stay.
- **Summary:** the four totals in one strip; the per-document breakdown folds away in two columns.
- **Requirement list** ("Manage requirement list", top right; also the admin's Academic Setup card): opens on the list itself for the current program and term (shown by name, not code). One row per requirement with what it is (document the student uploads, document the coordinator uploads for the group, or event), **When** (Before deployment, Before completion, Optional) and its due or event date, with Edit and Remove. **Add requirement** offers only requirements not on the list yet, with one "When is it needed?" choice instead of two checkboxes and an optional due date (event date for events). Remove is refused once any student has submitted or attended it ("Make it optional instead"), so no file is lost (new `DELETE program-terms/{id}/requirements/{id}`, audited, tested). The tracking table reloads after a change.
- One student fits on one screen (900 px instead of 1,821 px); 20 students take about 2,100 px instead of about 14,000 px.

## Endorsement letters uploaded once per group (2026-11-25)

One endorsement letter covers every student placed at a company, so students no longer upload it.

- **Coordinator** (Host Establishments, each host): an "Endorsements" section. "Upload endorsement letter" opens a form with the term (current term first), the received letter (PDF, JPG or PNG), received by, received date and the students with approved or active placements there for that term, all checked; any can be unchecked. Each letter is listed with term, number of students and received date, with View, Edit and Delete (each in a dialog). Coordinators only see their own programs' letters (coordinator_program rows of coordinator accounts; a dean is never treated as a coordinator).
- **Student** (Requirements): "Endorsement Letter" has no Upload button. "Not yet submitted" until a letter covers the student; then "Completed" with the received date and "View" to open the letter. A file a student uploaded earlier is kept but no longer decides the status; new uploads for it are refused.
- **Coordinator requirement tracking:** the same rule in each student's list and in the compliance totals.
- **Dean** (Host Establishments): her programs' letters, read-only, with the file.
- **Host supervisor** (Company Profile): which students were endorsed to their hosts; no file.
- **Requirements split:** the imported BSA row "Resume; Application Letter; Institutional Requirmeents" is now three requirements ("Resume", "Application Letter", "Institutional Requirements"), each with its own status and upload, in the program template and the term list (same settings). The combined type is kept inactive; nobody had submitted against it. The accountancy importer now splits such rows too.
- Schema (additive): `requirement_types.coordinator_provided`, `endorsements`, `endorsement_student`. Test data is never listed. Tests: `EndorsementTest` (6).

## Location preferences, proposed places and interests (2026-11-24)

- **Location preferences** (student profile): "How far can you travel from home?" (anywhere, 5, 10 or 20 km) and up to three preferred places, chosen from the cities where the student's program has active host establishments. Stored in two additive columns (`user_profiles.preferred_distance_km`, `preferred_cities`); an earlier free-text answer is kept and shown until places are chosen. Coordinators see both in the student's profile and history.
- **Opportunities filters** (student): Distance and Place, preset from the profile and changeable on the page. Internships whose distance is unknown are counted and explained when a distance limit is on. Recommendations are unchanged.
- **Propose a place** (student, My Internship): a company not yet in InternMatch, with address, contact, the work, how it was found and an optional document (PDF/JPG/PNG, private). Up to 3 waiting at a time; not once the student already has a placement. New table `internship_place_proposals` (additive).
- **Review** (coordinator, top of Pending Approvals): approve, ask for more information or decline with a reason; the student is notified and can add information and send it again, or withdraw. Approval does not place the student: progress is read from the real records (host establishment added, valid agreement covering the program, an eligible slot, then the placement), and the screen says the next step. "Add host establishment" creates the host from the proposal with the coordinator-confirmed number of interns (an existing host with the same name must be linked instead).
- **Students' interest** (coordinator, same page): which students marked interest in which eligible opportunities; previously stored but not shown anywhere.
- Tests: `PlaceProposalTest` (5) and `ProfileTest` additions.

## Windows close with the X only (2026-11-27)

| File | Change |
|---|---|
| `ui.tsx` (`ViewModal`), `AccountRegistry.tsx`, `AllocationWorkspace.tsx`, `ExcelImportButton.tsx`, `ImportHistory.tsx`, `RecommendationBatch.tsx` | The footer "Close" button is removed from every window; windows close with the X at the top (view-only windows also with a click outside). A window shows a footer only for real actions (Approve, Export results, Save, Cancel on forms). |

## Smooth sidebar, instant tabs (2026-11-27)

| File | Change |
|---|---|
| `frontend/src/components/im/AppShell.tsx` | Sidebar collapse and expand are smooth: width, background colour and the page padding move together on one 0.3 s ease-in-out curve; labels, group headings and the logo name fade instead of disappearing; the icons never move (measured: first icon stays at the same x while the width goes 255 to 72 px); the collapse arrow turns instead of being swapped. Link highlights fade (0.2 s). |
| `frontend/src/lib/listQuery.ts` (new), `RequirementWorkspace.tsx` | Requirements tabs: after the first answer the other tabs are loaded quietly in the background and every answer is remembered, so a tab you click shows its rows at once (about 0.15 s instead of 0.35 to 0.9 s) and then refreshes. While a new answer is on its way the table dims slightly instead of looking stuck; only the newest answer is ever shown, so fast clicking cannot mix tabs and rows. A review or upload clears the remembered answers. |

## Nothing moves when you click (2026-11-27)

| File | Change |
|---|---|
| List pages (`AccountRegistry`, `AuditLog`, `CoordinatorMonitoring`, `CoordinatorRecords`, `HostWorkspace`, `MoaWorkspace`, `MonitoringWorkspace`, `NotificationList`, `ReportWorkspace`) | Results are no longer cleared while new ones load: the current list stays on screen and is replaced in place, so changing a tab, a filter, the search or the page never makes the boxes and toolbars jump. |
| `RequirementWorkspace.tsx`, `RequirementCompliance.tsx`, `CoordinatorRecords.tsx` (Student Profiles), `CoordinatorMonitoring.tsx` | The summary boxes and the toolbar are drawn immediately (boxes show "-" until the numbers arrive); only the list area fills in, so nothing is pushed down on first load. |
| Toolbars | The "Clear" button is small, so it does not make the toolbar row taller when it appears. Measured on the real pages: clicking tabs on Requirements, Student Profiles and Agreements moves the header, boxes, toolbar and table by 0 pixels. |
| `NotificationController.php`, `NotificationList.tsx` | Notifications uses the shared layout: All / Unread / Read with counts, search and type over the whole inbox, mark-all-read and refresh in the header. Test in `ListFiltersCoverAllRecordsTest`. |

## One page layout for every list (2026-11-27)

| File | Change |
|---|---|
| `ui.tsx` (`ListToolbar`, `ListPager`, smaller `FilterTabs`), `formUtils.ts` (`selectClass`) | One layout for every list page: action buttons top right in the header (refresh as an icon); a compact toolbar with the filter tabs and the search box on the first row and extra filters (dropdowns, "Include test data", "Show archived") on the second row; the list; then one pager ("Showing 1-20 of 101 students", Previous, Page 1 of 6, Next). Tabs with nothing in them cannot be chosen, and an empty result is one short line inside the list (never a large empty box, the filter bar always stays). |
| Pages | Requirements, Recommendations, Pending Approvals, Student Profiles, Host Establishments, Agreements, Opportunities, Internship Progress, Evaluations, Accounts, Audit log, Reports, Notifications, student/supervisor monitoring lists and Import history all use it. |
| `HostWorkspace.tsx`, `HostController.php` | Host Establishments is a list (page height about 2,250 px instead of 18,500); a company's details, program capacity and endorsement letters open in a window. Search and "Location recorded / missing" apply to every establishment, with counts. Supervisors keep their company profile page. |
| `MoaWorkspace.tsx`, `MoaController.php` | Agreements is a list for every role with tabs Active / Expiring soon / Expired / Pending / No document (computed from the dates on the server, over every agreement), search and "Show archived"; details open in a window. |
| `OpportunityWorkspace.tsx`, `OpportunityController.php` | Opportunities: tabs Published / Draft / Closed / Archived and search over every opportunity ("Search this page" and the archived checkbox removed). |
| `ExcelImportButton.tsx`, `ImportHistory.tsx` | Import and Import history open in windows from the header instead of panels pushing the page down (the admin History tab still shows the list in place). |
| Tests | `ListFiltersCoverAllRecordsTest` covers hosts, opportunities and agreements counts. |

## "Missing" means the student's own documents; one filter bar everywhere (2026-11-27)

| File | Change |
|---|---|
| `backend/app/Http/Controllers/RequirementTrackingController.php`, `RequirementWorkspace.tsx`, `RequirementCompliance.tsx` | **Fix:** "Missing" listed every student only because the endorsement letter (the coordinator's upload) was not there yet. Now "Missing" is the student's own documents missing or returned; a new "No endorsement letter" filter shows the letter on its own. The top boxes count the students' documents, with a separate "Endorsement letters x of y" box. Tests in `RequirementTrackingTest` and `EndorsementTest`. |
| `frontend/src/components/im/ui.tsx` (`FilterTabs`) | One filter bar for every list: rounded tabs, each with the number of records across the whole list. Used on Requirements, Recommendations, Pending Approvals (placements and student readiness), the batch results window, Internship Progress, Evaluations and Accounts. |
| `MonitoringController.php`, `CoordinatorMonitoring.tsx` | Internship Progress and Evaluations: search (student, program, company) and "Needs attention" / "No submitted evaluation" are applied on the server to every placement, with counts ("Search this page" removed). |
| `AccountController.php`, `AccountRegistry.tsx` | Accounts: role and status tabs with counts over every account; "on this page" wording removed. |
| `AuditController.php`, `AuditLog.tsx` | Audit log: search (person, action, record ID) and the action filter (with counts) apply to every record; "Export all matching" downloads every matching record (up to 5,000) instead of one page. |
| Tests | `ListFiltersCoverAllRecordsTest` (Internship Progress, Accounts, Audit log). |

## Counts and filters cover every record, not one page (2026-11-27)

| File | Change |
|---|---|
| `backend/app/Http/Controllers/RequirementTrackingController.php`, `frontend/src/components/im/RequirementWorkspace.tsx` | Requirements "Show: All / Needs review / Missing / Complete": the counts are for every student in scope, and choosing one filters on the server and pages through all matching students ("Counts are for this page" removed). Same cell rules as the table. The data for the counts and the compliance summary is loaded once and shared, so the request stays within its query budget. Test in `RequirementTrackingTest`. |
| `backend/app/Http/Controllers/RecommendationReviewController.php`, `frontend/src/components/im/CoordinatorRecords.tsx` | Recommendations: the All / Needs review / Reviewed counts, the tabs, the search (student, company, opportunity) and the program filter apply to every recommendation, not one page of 30. Test in `RecommendationReviewTest`. |

## Delete batch runs, type a new requirement, sample documents (2026-11-27)

| File | Change |
|---|---|
| `backend/app/Http/Controllers/RecommendationBatchReportController.php`, `routes/web.php`, `frontend/src/components/im/RecommendationBatch.tsx` | Batch history: "Delete" on each run, with a confirmation; the saved run report is removed for good (`DELETE /api/v1/recommendation-batch-reports/{id}`, own programs only, audited as `recommendation_batch.deleted`). The students' recommendations are not touched. Test in `RecommendationBatchReportTest`. |
| `backend/app/Http/Controllers/RequirementController.php`, `frontend/src/components/im/RequirementWorkspace.tsx` | Add requirement: the list keeps every requirement and ends with "Other (type a new one)", which shows a name box and "A document students upload / An event students attend". The same name in other capitalisation or spacing reuses the existing requirement. Test in `RequirementWorkflowTest`. |
| Data (2026-11-27, test data only) | After backup `20261126T221626Z-6aefdc7e`, 400 sample PDFs were added as **Submitted** for the 100 **test** BSA students of term 3 (Resume, Application Letter, Institutional Requirements = parent consent and waiver plus student pledge, Weekly Accomplishment Report), each with the student's own name, address, number and skills, drawn signatures, `example.com` e-mail addresses and a small "Sample document for InternMatch testing" footer. Submission notes say "Sample document for testing (test student)." Real students (for example Anne Dela Cruz) were not changed; the endorsement letter was not created. |

## Faster "Regenerate batch" (2026-11-27)

| File | Change |
|---|---|
| `backend/app/Http/Controllers/StudentPortalController.php`, `routes/web.php` | New `POST /api/v1/recommendations/batch` (coordinator, up to 25 students, throttle 30 a minute): generates for each student exactly as "Generate" does, one failure never stops the others, and returns the top match before and after. Test in `SemanticMatchingTest`. |
| `frontend/src/components/im/RecommendationBatch.tsx` | The batch sends 10 students per request instead of one request per student with a 6.5-second wait between them (the old per-student limit of 10 a minute). About 101 students: from roughly 11 minutes of waiting to a few requests. Results and history are unchanged. |

## Endorsement letter before placement, for many students; no scrollbars (2026-11-27)

| File | Change |
|---|---|
| `backend/app/Services/Endorsements.php`, `EndorsementController.php` | **Order corrected: the endorsement letter comes before placement.** A letter can cover any enrolled student of the program and term who is not placed at another company (not only placed students), several at once. Options return the company name and, per student, "placed here" and "already has a letter here". Test data is still never offered. |
| `backend/app/Services/PlacementReadiness.php` | The endorsement letter counts again before placement (the earlier exclusion is undone), and it is complete when an uploaded letter covers the student (it is not a student submission). The lookup only runs when the requirement exists, so the list's query budget is unchanged. Tests: `EndorsementTest` (unplaced students, several in one letter, students placed elsewhere refused), `CohortAllocationTest` (not ready without the letter, ready and placeable after it). |
| `frontend/src/components/im/EndorsementWorkspace.tsx` | Letter window: choose the company first when opened without one; then term, file, received by and date; students with search, "Select all", and "Placed here" / "Has a letter here" tags; the button says how many students the letter covers. |
| `frontend/src/components/im/RequirementWorkspace.tsx` | "Upload endorsement letter" button in the Requirements header (one letter, many students). The student's Endorsement Letter cell can upload before placement, with that student ticked. |
| `frontend/src/components/im/AllocationWorkspace.tsx` | Texts follow the new order (the letter is part of "ready"); the after-approval endorsement prompts were removed. |
| `frontend/src/styles.css` | Scrollbars hidden everywhere (requested); wheel, touch, keyboard and dragging still scroll. |
| Fixes (2026-11-27) | Choosing a test company in the letter window showed "No query results for model [HostEstablishment] 22": the company list now offers only real, active companies, and the server answers a test company with a plain message. Every "not found" API answer now reads "This record was not found. It may have been removed, or it is not available to you." (`bootstrap/app.php`). A failed student load in the letter window shows the reason and "Choose another company" instead of "Loading students..." forever. Pre-ticked students who are not in the list are no longer counted or sent. With "Include test data" on, a test student's Endorsement Letter cell says letters are only for real students instead of offering an upload that cannot work. Test in `EndorsementTest`. |
| Letter window follow-up | An empty student list now says why (test students in this term, students placed at another company, students only in a test term), from `not_listed` in the options. "Received by" offers one-click names: the company contact (filled in by default), the company's active supervisors and names on earlier letters; any name can still be typed. Tests in `EndorsementTest`. |

## Placement window, automatic end date, academic check, proposals explained (2026-11-27)

| File | Change |
|---|---|
| `frontend/src/components/im/AllocationWorkspace.tsx` | Placement window ("Place <student>"): the company is one card with Change (the long list only opens when changing); a company with one supervisor gets that supervisor picked automatically; picking the start date fills in the end date from the program's required hours (BSA 400, BSIT 486) at the daily limit (8, or the term's `max_daily_hours`), Monday to Friday, skipping `INTERNSHIP_HOLIDAYS`, and says how it was worked out; the reason became an optional note; rejecting is its own step with its own reason. After approval a message points to the endorsement letter, and approved rows have "Upload endorsement letter". "Academic review" renamed "Academic check" and spelled out (enrolled in the practicum course, passed the required subjects, right year level; "4th year student" only for BSIT); approving needs the three ticks, "Not allowed" needs a reason. "Waiting: Resume, ..." opens that student's documents. |
| `frontend/src/components/im/RequirementWorkspace.tsx` | Opens with `?student=<name>` already searched; `&test=1` turns on Include test data for test students. |
| `backend/app/Http/Controllers/AllocationController.php` | The list also returns the holiday list and whether each student is test data. |
| `frontend/src/components/im/PlaceProposals.tsx`, `frontend/src/pages/student.tsx` | "Places proposed by students" and the student's "Your proposed internship places" explain where it is done (My Internship, Propose a place) and the three steps. The student Opportunities page points to Propose a place when a company is not listed. |

## Pending Approvals in plain steps, group actions, undo approval (2026-11-27)

| File | Change |
|---|---|
| `backend/app/Services/PlacementReadiness.php` | **Fix.** The endorsement letter (coordinator-provided requirement) no longer blocks placement. It can only be uploaded after a placement is approved, so it made every student "not ready". Test added in `CohortAllocationTest`. |
| `frontend/src/components/im/AllocationWorkspace.tsx` | Three numbered steps at the top (Get students ready, Choose a company, Approve) with live counts. Create proposal batch now explains itself first (ready / not ready counts; disabled with an explanation when nobody is ready) and then shows what happened: how many got a company and why the others did not. Placements: tick several (or "Select all with a suggested company") and "Approve selected": one supervisor per company (picked automatically when the company has only one), one set of dates and reason; each student is checked as usual and failures are listed by name. Rows without a company show what the student still needs today, and students placed some other way are marked "Already placed" instead of "Needs decision". Step 1 card: what "ready" means in plain words, filters (Not ready, Needs academic review, Waiting for documents, Ready, Already placed), each student's checklist (academic review done/to do, documents approved/waiting with names), and "Confirm academic review" for several students at once. Academic review for one student uses Allowed / Not allowed choices. Place student manually lists only ready students; "Why are N students not listed?" shows what the others need. |
| `backend/app/Policies/RequirementSubmissionPolicy.php`, `backend/app/Services/RequirementReviewService.php` | Approved by mistake: a coordinator may move an approved document back to "under review" (nothing else), recorded as `requirement.approval_undone`. Test extended in `RequirementWorkflowTest`. |
| `frontend/src/components/im/RequirementWorkspace.tsx` | Review window: "Approved by mistake? Undo approval" on an approved document, with a confirmation; afterwards Approve and Return for correction are available again. |

## Pending Approvals redesigned, and manual placement (2026-11-27)

| File | Change |
|---|---|
| `frontend/src/components/im/AllocationWorkspace.tsx` | Header holds "Create proposal batch" and "Place student manually". Program and term shown as text (one) or buttons (several), no drop-down. Four count tiles (Needs decision, Approved, Rejected, Students ready). One list with tabs and search; students with a suggested company first, students the system could not place marked "Not ready yet". When nothing is listed, two cards explain the two ways to place students. Review window: company is a searchable pick-list (only this term's opportunities), supervisor is buttons, dates and reason below; the system's suggestion is shown on top. New "Place student manually" window: pick a ready student (not-ready students shown greyed with the reason, placed students hidden), company, supervisor, dates and reason. Student readiness stays in a collapsible section at the bottom. |
| `frontend/src/pages/coordinator.tsx` | "Places proposed by students" moved below the placement list. |
| `backend/app/Services/CohortAllocation.php` | New `placeManually()`: records a one-student proposal marked `manual` and approves it through the same `decide()` checks (readiness, program, term, slots, MOA dates, supervisor at the host). Nothing is saved if a check fails. |
| `backend/app/Http/Controllers/AllocationController.php`, `routes/web.php` | New `POST /api/v1/enrollments/{enrollment}/manual-placement` (coordinator, own programs only). The list returns manual placements apart from batches (a manual placement never hides the batch), loads all items in one query, and adds the company name and term to each opportunity. |
| `backend/tests/Feature/CohortAllocationTest.php` | Two tests: manual placement works without recommendations, is limited to the program's coordinator, is listed apart from the batch and cannot place a student twice; and the usual checks (supervisor, MOA dates, requirements, reason) still refuse it. |

## Coordinator Recommendations page, shorter and easier to read (2026-11-25)

| File | Change |
|---|---|
| `frontend/src/components/im/CoordinatorRecords.tsx` | Page renamed "Recommendations". Header holds Batch history and Regenerate batch. One info strip (ranking line, judgment counts, link to Pending approvals) replaces three boxes. One toolbar: All / Needs review / Reviewed tabs with counts, search, program filter only when there are several programs, refresh icon. Matches are grouped by student, best score first, top three shown with "Show more"; status shows the last judgment (Suitable, Unsuitable, Uncertain) or Needs review. Phones get one card per student instead of a wide table. Review window: the judgment is three choices instead of a drop-down. |
| `frontend/src/components/im/RecommendationBatch.tsx` | Batch history and batch results open in windows instead of filling the page. The run window shows the program as text (one program) or as buttons (several), no drop-down; "Include test data" lives in the run and history windows; a progress bar shows while it runs. Results have count filters (Updated, Unchanged, Skipped, Failed) and a search. |
| `frontend/src/components/im/RankingSummary.tsx` | One line instead of a card; test mode is a badge. |

No backend change. Button names used by earlier checks (Regenerate batch, Regenerate recommendations, View results, Export results, Review recommendation #id) are kept.

## Backup retention limited to production (2026-11-24)

The retention added on 2026-11-23 (keep the newest 14 backups) also ran for local backups and, on 2026-11-24, removed 21 local backups dated 2026-10-26 to 2026-11-18 from `backend/storage/app/backups` (no other copy existed). Retention now runs only on the production server (`INTERNMATCH_PRODUCTION=1`) or when `INTERNMATCH_BACKUP_KEEP` is set; the local Windows task never deletes a backup (`deploy/test_recovery.py`). The 18 newest local backups (2026-11-18 onward) remain.

## Simpler student import and skills page (2026-11-24)

- **Student import in one step** (`StudentImport.tsx`): choose the term (preselected) and the file; uploading, column matching and checking run automatically. The screen says how many students are ready and lists the rows that need fixing in plain words; **Import N students** saves the ready ones (rows that need fixing are left out). Host, opportunity and agreement imports keep the detailed screen.
- **Why imports failed:** the file's Academic Term had to match the stored name exactly, and the BSA term is stored with an en dash ("AY 2025–2026 First Semester") while Excel users type a hyphen. Program and term are now compared ignoring case, spacing and dash style, and the message names the expected term. Clearer row messages for a missing e-mail, a Student ID that is not 6 digits and a missing year level.
- **Contact number** (every role's profile): 11 digits starting with 09. The field accepts digits only (up to 11) and counts them; the server rejects anything else and stores common forms (`0917 123 4567`, `+63 917-123-4567`, `917-123-4567`) as `09171234567`. Host establishment contact numbers are unchanged (they may be landlines).
- **Preferred internship location** (students): chosen from the cities of the host establishments linked to the student's program, plus "Anywhere" (`PreferredLocations`), instead of free text; an earlier free-text answer stays selectable. Coordinators now see it in the student's profile and history. Recommendations do not use it.
- **Competencies page** (`StudentCompetencies.tsx`): one "Your skills" list with four plain levels (Beginner, Developing, Proficient, Advanced) instead of a 0-100 percentage; clicking a level saves it. "Add skills" shows searchable chips of the program's skills not yet added: click a skill, then a level. Skills without a level are flagged. Levels are stored as 25/50/75/100; earlier ratings show as the nearest level and change only when the student picks another.

## FR-16 dashboards and analytics finished (2026-11-24)

Coordinator and dean dashboards and analytics checked in a browser at 1440 px and 390 px with no console or API errors.

- **Dean Analytics scrolled sideways on phones (77 px):** the screen-reader data tables behind each chart were hidden with `sr-only` on the `<table>` itself, and a table never shrinks below its content. The hidden class is now on a wrapper (`charts.tsx`), for every chart.
- **Empty statistics:** "No records", "No evaluations" and "Not recorded" were printed at number size (and wrapped). The cards now show a dash with the reason underneath ("No enrollment records yet", "None submitted yet", "No placement with saved locations yet"), on the coordinator Analytics page and the dean dashboard.
- **Generate report:** the button stays disabled until a cohort is chosen; a line now says so.
- **Development preview banner:** it said "Production deployment and final user acceptance are pending" on every page, including on the live site. It now shows only in local development, or on a staging copy built with `VITE_PREVIEW_NOTICE=1`.
- **UAT checklist rewritten** (`docs/UAT_CHECKLIST.md`): the old one described features this system does not have (applying, job posting, impersonation, a `/login` page). It now follows the real flows in order, 49 scenarios across the five roles plus access, privacy, browser, phone, speed and HTTPS checks, with a results summary and sign-off.

## Production deployment readiness (2026-11-23)

A full production rehearsal (a fresh-clone copy started with `docker-compose.production.yml` under a separate project, self-signed certificate, empty database) found and fixed these. Each would have stopped or broken a first deployment:

- **Backend never started on a new database:** the start script cleared the database cache before migrating. It now clears only the config cache first (`backend/docker-entrypoint.production.sh`).
- **Production served by the development server:** the backend now has a `production` image target (Apache with PHP's production settings and OPcache, Composer without dev packages, config/route/view caches); local development keeps the `development` target.
- **Laravel did not know it was behind HTTPS:** `TRUSTED_PROXIES` and `FORCE_HTTPS` were set but never read. Laravel now trusts the proxy (it sees HTTPS and each user's IP, so sign-in rate limits are per user instead of shared) and forces https:// links. Tested in `ProductionProxyTest`.
- **Management area broken behind Nginx:** Livewire's hashed script path (`/livewire-xxxx/`), the admin bundle (`/admin-ui/`), the theme stylesheet and the seal image went to the frontend (404); a nested static-file rule also caught Filament's JS and CSS. Nginx now routes them to Laravel; the Content-Security-Policy allows the panel's Google font; the favicon link is relative (an absolute one was built as http://).
- **Admin dashboard crashed on an empty installation:** dashboard items rendered a router link outside the portal router ("Cannot read properties of null (reading 'stores')"). They now render a plain link inside the management area.
- **Frontend build failed:** `NODE_ENV=production` made `npm ci` skip the build tools; the admin bundle (not in git) was never built. Both fixed in the frontend command.
- **Ports exposed and Nginx not configured:** Laravel (8000) and the frontend (8080) were published on all interfaces; only Nginx is now. The Nginx config is a template that fills in `DOMAIN_NAME` (the literal `${DOMAIN_NAME}` would have stopped Nginx).
- **No first administrator:** production never seeds accounts. New `php artisan internmatch:create-first-admin` (hidden password prompt, same password rules, refuses once an admin exists; tested).
- **Certificates:** `deploy/ssl-setup.sh` uses certbot standalone mode with stop/start hooks (the webroot mode needed Nginx, which needs the certificate).
- **Deploy and backups:** `deploy/deploy.sh` checks Compose 2.24+ and every required setting, backs up first, restarts the services that run the code (a git pull alone does not), and waits for health. Backups keep the newest 14; `deploy/install-backup-cron.sh` schedules them nightly (FR-19).
- **Settings:** every production value comes from the server's `.env`, with required ones enforced (`APP_KEY`, `DB_ROOT_PASSWORD` separate from the app user, `MAIL_*`); see `docs/PRODUCTION_DEPLOYMENT.md`.

Rehearsal result: all services healthy; HTTP redirects to HTTPS; landing, portals, `/manage`, every administration section, Filament assets and the admin bundle load with no console errors; cookies `Secure`; backup and isolated restore drill passed (74 tables).

## Known issues and suggestions not implemented

- `LiveDashboard.tsx` was no longer used by any role and was deleted after confirming nothing imports it.
- Tables on phones scroll sideways inside their card rather than switching to a card layout.
- 12 existing lint warnings (`react-refresh/only-export-components`) remain; `npm audit` reports 9 existing vulnerabilities in TanStack Start, vite, zod and two smaller packages.

## Top bar and Requirements page (2026-11-27)

- The logo area at the top of the sidebar now sits on the same maroon bar as the page header, so the top of every portal is one band with no white block or seam. The seal has a light ring so it stays clear on maroon.
- Requirements tracking: the totals box (Approved, To review, Missing or returned, Compliance, Endorsement letters, Compliance by document) is removed. The student tabs below already give the counts that matter, so the list now starts right under the page title.
- One refresh icon for every list page: the same round-arrow button now sits at the right of the page header on Requirements tracking, Pending Approvals, Internship opportunities, Reports, Internship monitoring and the Audit trail (which had a text button), matching Student profiles, Recommendations, Host establishments, Agreements, Accounts and Notifications. Pages that are forms or settings have no refresh.

## Memorandum of Agreement wording, Monitoring settings, standard controls (2026-11-27)

- "Memoranda of agreement" and the short form "MOA" now read "Memorandum of Agreement" in page titles, buttons, messages, the admin sidebar ("MOA Records"), placement errors and expiry notifications. Reference codes such as MOA-12 are unchanged.
- Monitoring settings: the program opens straight away (no "Select program" dropdown; programs show as tabs only when there are several). Alert rules are shown as a readable grid for the selected term with a "Standard settings" or "Department settings" label and an Edit button; the evaluation rubric is a table with a "New rubric version" button. The edit windows lost the term dropdown and the technical wording.
- The last old-style dropdowns and inputs (Accounts, Administration, Excel import, first password, Programs, Supervisor monitoring) now use the same field style as every other page.

## Smooth everywhere, and an app-styled dropdown (2026-11-27)

- Every page: data you just saw is remembered for 30 seconds, so going back to a page or tab shows it at once. Saving anything, or pressing the refresh icon, always loads fresh data. Chat, the notification bell, sign-in and exports are never remembered.
- Sidebar: resting the pointer on a link loads that page (its code and its first data) in the background, so it usually opens already filled. A new page fades in softly instead of popping; nothing slides or moves.
- A thin gold bar runs across the very top of the window while the system waits more than a moment for the server, on every page.
- Dropdowns: the browser's grey list is replaced on every page by the app's own list (rounded, a check on the chosen item, highlighted on hover, typing a letter jumps to it, arrow keys and Enter work). The box keeps the same width whatever is chosen. Forms and test scripts still work because a hidden standard dropdown stays underneath.
- Audit trail and the coordinator sidebar now say "Memorandum of Agreement" instead of "Moa" or "Agreements".

## List fade on every page, and a new coordinator dashboard (2026-11-27)

- Every list page now does what the Requirements page did: when a tab, search, checkbox, dropdown or page change has to wait for the server, the list under the toolbar fades a little and comes back when the new results arrive. Quick answers show no fade. Loading ahead of time (tabs, sidebar hover) never fades anything.
- Tab counts keep a fixed width, so the search box beside them no longer shifts when a count goes from 1 to 101.
- Coordinator dashboard redesigned and about half as long: a greeting with today's date; one strip of five key numbers (each opens its list); "Needs your attention" as a work queue with a count, explanation and action button per item (or an "all caught up" message); a placement progress bar (awaiting, pending, active, completed) with placement rate and evaluation average; compact panels for skills companies ask for, distance to the company, and company agreements with plain status labels. The refresh button is the standard icon.

## Dashboards with charts, same design for every role (2026-11-27)

- One set of dashboard parts (DashboardKit) used by all five dashboards: greeting header, a strip of key numbers that open their lists, a work queue with counts and action buttons, donut charts with the total in the middle, an area chart for weekly certified hours, rounded bar charts, simple bar lists, a progress ring, and white panels with small "open" links. Light and dark mode both checked.
- Coordinator: placement status donut, certified hours per week (16 weeks), saved recommendations by similarity score, skills companies ask for, distance to the company, company agreements.
- Dean: placement and completion by program, placement status donut, distance, certified hours per week, approved reports; programs switch with tabs instead of a dropdown.
- Supervisor: interns by status donut, certified versus required hours per intern, assigned interns with initials.
- Administrator: accounts by role donut, placement status donut, programs with coordinator status, recent activity as a timeline.
- Student: internship hours progress ring, requirements donut, placement card, checklist, top three recommendations.
- The "Similarity score" help tip on the right-most card opens to the left, so the page no longer gets wider than the window.

## "Include test data" remembers your choice (2026-11-27)

- The switch is now one setting for the whole app: turn it on once and every page that has it (dashboard, Requirements, Recommendations batch, Analytics, Reports, Dean and Admin dashboards) shows test data, also after reloading or signing in again, until you turn it off. Turning it off anywhere turns it off everywhere, including other open tabs.
- It is remembered per account in this browser only; it is a viewing preference and is not saved on the server.

## Philippine phone number rules (2026-11-27)

- One rule for the whole system, on the server (app/Support/PhoneNumber.php, app/Rules/PhilippinePhone.php) and in the browser (lib/phone.ts):
  - Personal numbers (every account's profile): Philippine mobile only, 09 + 9 digits.
  - Company numbers (host establishments, the company number on a student's place proposal, the admin company form): mobile or landline with its area code (02 8123 4567, 084 655 1234).
  - +63 / 63 is accepted and saved as 0; spaces, dashes, dots and brackets are ignored. Digits are never added, removed or changed: a number typed without its first 0 (917..., or 9171234567 from Excel) is rejected with a message, not fixed silently. Numbers are stored as text, so the leading 0 is kept.
- Duplicates: a personal number already used by another account cannot be saved (the message never says whose it is). A company number used by another company only shows a warning, because offices share lines.
- The number box (PhoneInput) checks while typing and on paste, and never alters what was typed: wrong characters, a wrong start or too many digits show at once; "too short" shows when leaving the box; a valid number shows "Saved as 0917 123 4567". It also asks GET /phone-numbers/check for duplicates.
- Replacing a saved number (profile or company) asks first, showing the old and the new number. The change is recorded in the audit trail without the numbers themselves.
- An untouched old number is not re-checked, so an old invalid number never blocks saving other fields; it must be fixed when edited.
- Numbers are shown grouped (0917 123 4567) in company details, place proposals and student history.
- `php artisan internmatch:phone-numbers` lists saved numbers that break the rules or are shared by several accounts. Read-only, numbers masked to the last 4 digits.
- Excel imports do not read contact numbers today, so there is nothing to validate there yet. If a contact column is added, it must use the same rule and report bad rows by row number.

## One "Test data" switch for every page, Getting started, test guide (2026-11-27)

- A "Test data" switch sits in the top bar for coordinators, deans and admins, on every page. On: every page shows test records. Off: no page shows them. The switches already on some pages follow it.
- The server now leaves test records out of every list unless asked (SyntheticData::hide): student profiles, recommendations, Pending Approvals (students, proposals, opportunities, supervisors), internship progress and evaluations, host establishments, Memorandum of Agreement, opportunities, accounts, audit trail, reports, proposed places and the accessibility map. Students and supervisors only see their own records and are never filtered.
- Student dashboard: a "Getting started" box with the 5 steps before placement (phone and home, skills, documents, recommendations, placement), ticked from the student's own data, with "Do this now" on the next step. It disappears when all are done.
- docs/TEST_GUIDE.md: a short, simple guide to test the whole journey and then every page, role by role, with tick boxes.

## Test data: only the top-bar switch (2026-11-27)

- The "Include test data" checkboxes on the dashboards, Requirements, Recommendations batch, Analytics and Reports are removed. The small switch in the top bar is the only control; it is quiet (same muted look on or off, only the knob moves).
- Lists go back to the first page when the switch changes.

## Supervisors: their companies, and a clearer Assigned interns page (2026-11-27)

- A supervisor's sign-in now carries the companies they are linked to (one supervisor can have several). The account menu, the dashboard greeting and the Assigned interns page name them; with more than one, the interns list can show one company at a time (counts per company come from the server).
- Assigned interns: one card per intern with initials, program and position, company, dates, certified hours against the requirement, "On track" or what needs attention, and whether the final evaluation is done. Hours, Journals and Evaluate open the intern in a window, where you can switch between the three; the list stays where it was. Tabs: All, Needs attention, Not yet evaluated; search by intern or company.
- When a window opens on top of another, Escape closes only the top one.

## Current semester and History, deployment checks, real dates (2026-11-27)

- Current term vs History: a term is current while it is open. `internmatch:close-ended-terms` runs daily at 00:10 (Manila) and closes every term whose end date has passed. Nothing is deleted or moved: Student Profiles, Recommendations, Requirements, Internship Progress, Pending Approvals and the dashboard show the current term by default, and earlier terms under a "History" switch (Current term | History).
- Imports: students and the coordinator workbook can only be imported into an open term; the import window lists open terms only.
- Deployment: Start deployment now re-checks, at that moment, that the student is still enrolled, that every requirement needed before deployment is approved (lists the missing ones), and that the student has not already completed the program's required hours. Placement approval also refuses a student whose hours are already complete.
- Status: Student Profiles shows Completed and Incomplete for finished placements (before, they showed "Not Placed"), and Not placed / Not assigned only when there is no placement.
- Dates: every date check uses today's date in Asia/Manila. Approved placements whose end date passed without starting are flagged "Period ended, never started" in Internship Progress and listed in the coordinator's work queue.
- Weekly Accomplishment Report is written during the internship, so it is no longer a condition for starting it (fixed on the BSA test term, and in the Accountancy source importer).

## Students who do not finish their hours (2026-11-27)

- Each program keeps its own required hours (BSA 400, BSIT 486, BSCS 350; others are not set yet, and their students cannot be placed until they are).
- "End as incomplete" (coordinator, Internship Progress): ends an active deployment before the required hours with a reason (stopped attending, company closed, term ended). Supervisor-certified hours are kept; uncertified logs are left out. Student and supervisor are notified; the reason is in the audit trail and on the record. Stored in the new placements.closure_reason column (additive migration).
- The student can be placed again: Pending Approvals shows "Needs X more hours (Y of Z done)".
- Finishing counts every placement of the enrollment: End deployment accepts the hours certified here plus earlier placements (for example 6 + 4 of 10). Below the total it now suggests ending as incomplete.
- Coordinator work queue: "Students who still owe internship hours" and "Deployments still open after the term closed".

## BSA test semester, test imports and practice endorsements (2026-11-27)

- New command `internmatch:make-test-term {program}`: opens a test semester for a program (term, program term with its requirement list, slots and one published opportunity at each test company whose Memorandum of Agreement covers the program today). Everything is test data; running it again adds nothing. Run for BSA: SYN-BSA-2026-T, 27 Nov 2026 to 27 Mar 2027, 9 companies (backup taken first).
- Students imported into a test term are marked as test data automatically (only the records that import creates).
- Endorsement letters: with the Test data switch on, a test company can be used to practise. Its letter offers test terms and test students only; real companies offer real students only, so test and real records never mix.

## Recommendations: freshness, explanations, quick review; Pending Approvals batches (2026-11-27)

Recommendation ranking is unchanged (similarity score, then distance; raw score shown, no labels).
- Out of date: the student's list says when it is out of date (their skills changed, or internships for their program and term were added or changed) or missing; the coordinator's recommendation batch can generate only for those students.
- Why this match: each card shows "Matches X of Y skills" with the skills the student has and does not have. An internship with no listed skills says it was matched on its title, description and tasks; such internships are never excluded.
- Empty list: says why (semester closed, nothing published for the program, or no slots / no valid Memorandum of Agreement), or asks the student to add skills.
- Quick review: Suitable / Not suitable / Unsure on each unreviewed recommendation opens the review with that choice and an editable reason; a meter shows real reviews toward the 30 + 30 needed for learning.
- Pending Approvals: batches are per program, semester and academic year, for open semesters only. A batch includes only students who still need placement (placed, completed or done with their hours are left out; incomplete students are included). Each student's newest entry is the one to decide; older entries are History and can no longer be decided. Tabs: Needs decision, No company yet (goes into the next batch), History. Sorted by year level (highest first), then name. Before a batch, missing or outdated recommendations are updated first (10 students at a time); students without skills are listed so they can add skills or be placed manually.
- `internmatch:make-test-term` now queues the matching data for the internships it creates; the 9 BSA test internships had none and were updated.

## Pending Approvals and Recommendations made simpler (2026-11-27)

- Pending Approvals: one-line subtitle; the three step boxes (which repeated the header buttons) are replaced by one strip of four numbers (Not ready yet, No company yet, Needs your decision, Approved) that open their list; long explanations fold under "How does this work?" (Places proposed by students, Students not ready yet).
- Recommendations: the subtitle says the three steps in one line; the page opens on "Needs review"; "Regenerate batch" is now "Update recommendations" and "Batch history" is "Past updates"; slots read "2 slots · valid agreement".

## Target completion fills itself (2026-11-28)

- Edit enrollment: Target completion is calculated from the enrollment date: the program's required hours at the daily limit (8 by default), Monday to Friday. It follows the enrollment date; a date typed by the coordinator is kept, with "Use the calculated date" to go back. The same rule (lib/schedule.ts) sets placement end dates in Pending Approvals.

## Official UM evaluation forms, batches and the BSA 2025 update (2026-11-28)

- Evaluations use the two official UM forms, worded as printed: F-13050-010 Individual Practicum Evaluation (supervisor rates the intern; Section I is one rating plus the company's tasks and hours) and F-13050-026 HTE Evaluation (the intern rates the company, under the Evaluations tab). Ratings are 5 to 1 buttons with the form's scale. The supervisor never sees the intern's HTE evaluation, and it is left out of intern ratings. BS Accountancy now uses F-13050-010.
- Completed: an internship can only be marked Completed when every required document is approved, the required hours are certified, and both evaluations are submitted. The message names what is missing.
- Dashboards (coordinator, dean, admin, supervisor): Batch selector and Include test data switch side by side in the header; they filter every figure together. The batch opens on the current term (real terms first). On dashboards the top-bar switch is hidden.
- Current term: the semester is shown beside the Current term / History tabs and on Pending Approvals, e.g. "AY 2026–2027 · 1st Semester · Aug 10 – Dec 19, 2026".
- History: one tab per past term, labelled like "AY 2025–2026 · 1st Semester (Aug 19 – Dec 18, 2025)" (Student profiles, Recommendations, Internship Progress, Requirements).
- Memorandum of Agreement: Expiring soon now means 60 days or fewer; the Expired tab is "History (expired)"; a stored PDF shows inline in the agreement window.
- Holidays (Aug 21, Aug 25 and Dec 8, 2025, plus INTERNSHIP_HOLIDAYS): no time can be logged on them.
- `internmatch:update-bsa-batch` (dry run unless `--apply`, safe to run again) updated the synthetic BSA batch AY 2025–2026 1st Semester from the Excel: term dates Aug 19 – Dec 18, 2025; 61 Completed and 5 Incomplete with certified hours; holiday attendance moved as make-up time to the same week (max 8 hours a day); 6 holiday absences removed; requirement files replaced by synthetic placeholder PDFs and approved by jm.flores (marked synthetic); company endorsement letters attached unchanged.
- Endorsement letter: previewed like the other requirements (PDF shown in the window, Word files drawn as pages or shown as text, with Download), for the student (Requirements, View), the coordinator (Requirements review) and on the company's letter window. Shared component: FilePreview.
- Student profiles: one Status per student (Deployed, Pending approval, Approved, Completed, Incomplete, Not placed, Withdrawn) as tabs with counts; the separate "enrollment status" filter (whose "Completed" was never set and showed 0) and the Enrollment column are removed. Sort: Name, Status (in progress, finished, not placed, withdrawn), Program. In History the past-term tabs replace the term filter. A short legend explains each status.
- Import history: opens on the Student profiles page (no window), with a close button; the admin History tab shows the same panel. Each import has Delete: after a confirmation it permanently removes the import record, its uploaded file and any login details not downloaded yet. Imported students stay. Only the person who made the import can delete it; the deletion is in the audit trail.
- Import history is its own page (Student profiles → Import history, with Back to Student profiles).
- Holidays: the official Philippine holidays for SY 2026–2027 (Proclamations No. 1006 and No. 1427; NCR-only days left out; Eid'l Fitr and Eid'l Adha 2027 to be added when declared) and Oct 31, 2025. No time can be logged on them, and Target completion skips them.
- 2025 BSA batch: the 66 supervisor evaluations are in the official form F-13050-010 (each item carries its section's rating from the test data); attendance on Oct 31, 2025 moved as make-up time to the same week; no deployment reaches into the next batch (latest end Dec 19, 2025). `internmatch:update-bsa-batch --only=` runs chosen steps only, so changes made in the app are kept.
- Removed the "Synthetic testing cohort 2026" term and all its records (the 9 demo login accounts are kept). AY 2026–2027 · 2nd Semester is archived (hidden) until needed; an admin can restore it.
- Memorandum of Agreement: the 10 synthetic BSA agreements (UMTC-BSA-MOA-2024-001 to -010) are attached with their PDFs to HTE-001 to HTE-010, marked as test data; the companies' own details are unchanged.
- Dashboard: turning Include test data on moves the Batch to the newest batch with test students when the one on screen has none, and back to the current batch when turned off; each batch in the list shows its number of students (or "no students yet").
- Evaluations as the printed UM forms: "HTE to Intern" (F-13050-010, the supervisor rates the intern) and "Intern to HTE" (F-13050-026, the intern rates the company) are drawn as the paper sheet in the app (View form) and filled in on the sheet itself (blanks typed in, boxes ticked, Section I task lines with hours and rating; Section I's rating is the average of its lines). Export PDF downloads the same sheet on long bond paper. New: `OfficialEvaluationForm.tsx`, `officialForms.ts`, `resources/views/evaluations/form.blade.php`, `GET placements/{id}/evaluations/{evaluation}/pdf`; additive column `evaluations.form_details`.
- 2025 BSA batch: each of the 66 interns has a submitted F-13050-026 (varied ratings per company and intern, written comments; test data); the F-13050-010 Section I lines list each intern's own journal tasks with hours adding up to the certified hours; time logs add up exactly to the certified hours; every weekly journal is approved with a submission date.
- Document previews fit the window: Word files (endorsement letters) are scaled to the window width, PDFs open at page width; agreements and a student's own requirement revisions use the same preview (Preview / Download per revision). Shared: `FitToWidth`, `useFitWidth`.
- Company page: "Interns at this company", grouped by semester, with each intern's result (Completed, Incomplete...), hours (e.g. 400 of 400), dates and supervisor (`GET hosts/{id}/interns`).
- Requirements: each student is counted in one group only, the step they are waiting on (Student still has to submit, Waiting for your review, Needs endorsement letter, Complete), so the groups add up to All.
- Student profiles: a line under the status says why a student is not placed (e.g. "Documents not complete: 3 of 4 approved, 1 waiting for review") and how far an Incomplete internship got ("Stopped at 240 of 400 hours").
- Companies: only the 10 BSA companies (DAE-HTE-001 to -010) are shown. The 66 interns of the 2025 batch moved from HTE-101..120 to them, each old company's group together (HTE-111+120, HTE-114+117 and HTE-101+113 share one company), with a copied opportunity, the company's own agreement (UMTC-BSA-MOA-...), its supervisor account linked, and the endorsement letters re-addressed to the new company (layout kept; new files marked as test data; HTE-102 from its Word copy). Hours, logs, journals and evaluations are unchanged. The 26 other companies, with their 24 opportunities and 25 agreements, are archived (restorable); the one QA test placement at "Synthetic QA Software Host" was cancelled first. `update-bsa-batch` counts every letter of a company, so running it again changes nothing.
- Student profiles → History is view-only: Edit enrollment and Withdraw are gone for past terms (the server refuses them too); each student has View. A student who was never placed has **Move to next term** and **Not continuing** (graduated, dropped or stopped; a reason is required). On the Not placed tab, tick students (or Select all) and move them together. The coordinator picks the term (current or upcoming); the student is added there as Not placed, "Waiting for endorsement (moved from …)", and the old record shows "Moved to …". Nothing of the old term is copied (no attendance, logs, evaluations or documents). A student already in that term is skipped with "<Name> is already in this term."; the others move. Students with Completed or Incomplete placements stay in History without the button. "Requirements incomplete" is shown next to the name. Only coordinators and admins can do this, and only when they click. New tabs: Moved, Not continuing. Moving into an ended term is allowed only for AY 2025–2026 1st Semester → 2nd Semester (`internmatch.move_into_ended_terms`). New: `TermTransfer`, `EnrollmentTermController`, `MoveToTerm.tsx`; additive columns on `student_enrollments`.
- AY 2025–2026 · 2nd Semester (Jan 12 – May 15, 2026) created as an ended term (in History) with batch 2 from the coordinator's folder: 27 BS Accountancy interns, all Completed with 400 hours at the 10 companies; daily time records and 314 weekly accomplishment reports (with their PDFs) from the reports; Resume, Application Letter, Institutional Requirements approved with their PDFs; one endorsement letter per company (PDF); F-13050-010 with the 7 task lines and ratings as on each PDF; each intern's F-13050-026 with the exact ticks; and the coordinator's F-13050-026 for each company (shown on the company's page with View form / Export PDF, never on an intern's record or to supervisors). All marked as test data.
- The 10 companies: full addresses from their agreements, and approximate map points from the batch-2 workbook (replace with exact pins when known).
- Holidays: Jan 1, Feb 17, Mar 20 (Eid'l Fitr), Apr 2–4, Apr 9 and May 1, 2026 added; Eid'l Adha is not listed.
- Filter tabs wrap onto more lines on narrow screens instead of sliding under the search box.
- Current term vs History everywhere: a page's Current term view shows only the current semester's records; earlier ones only under History (now also for supervisors' pages, Opportunities, and a company's interns). The semester (or, in History, a small dropdown of past terms) is on the LEFT under the page title; Current term / History and the other buttons are on the RIGHT, on the same line. Nothing moves when you switch (checked in a browser at desktop and phone width). Dashboards: the Batch dropdown in the same place and style.
- Companies and agreements: Current / Archive (like Current term / History); the archive opens on the same page.
- Opportunities: "Copy from a past term" copies that term's opportunities into the current term as drafts (title, tasks, slots, programs, skills).
- Incomplete internships: the student stays in the current term's lists even after their own term ended, with "Needs extension: X of 400 hours done, Y hours left" (own status tab and sort). **Extend internship** continues the internship at the same company and supervisor until the chosen date (end date suggested from the hours left, weekdays, holidays skipped); hours already certified still count.
- Windows (modals) are more compact; the company window shows one part at a time (Details, Interns, Endorsements, Program capacity); document previews are 60% of the screen tall.
- Pickers made of buttons are dropdowns (Pending Approvals: Program and term; Update recommendations: Program).
- One font (Public Sans) everywhere, also the landing page (the printed UM form keeps the paper's fonts). The browser-tab icon is the UM seal (the old Lovable icon is gone).
- AY 2025–2026 · 2nd Semester shows as "Jan – May 2026" (months and year only). Company map points are street-level from OpenStreetMap for 8 companies (First Avenue and DECA Homes are not on the map; those 2 keep the area point). Eid'l Fitr 2027 and Eid'l Adha are not holidays.
- Opportunities → Copy from a past term: fixed. Write requests did not carry "Include test data", so test opportunities were never found and nothing was copied; the request now sends it, and the message says what happened (copied, already there, or nothing to copy and why).
- Term labels everywhere (dropdowns, current semester): the start month, then the full end date, e.g. "AY 2026–2027 · 1st Semester (Aug – Dec 19, 2026)"; a term without exact days stays "(Jan – May 2026)". The dashboard Batch dropdown shows the dates too.
- Aurelio-Yap and Solas Law and Accounting pinned on 1st Avenue (OpenStreetMap). EA Bookkeepers R Us (DECA Homes Tagum) keeps its area point: no DECA Homes in Tagum is on the map or online.
- AY 2026–2027 · 1st Semester now ends Dec 18, 2026. Its 10 opportunities copied from the 2nd Semester are published (test data copies). EA Bookkeepers R Us keeps the map point from its data.
- Every semester dropdown and term column shows the full name, e.g. "AY 2026–2027 · 1st Semester", never "First Semester" or "BSA · First Semester" (shared `lib/term.ts`).
- Imports: every Import Excel button (students, host establishments, agreements, opportunities) has **Fill in the Excel template** (each template has a "How to fill" sheet) and an **Import history** link. Host, agreement and opportunity imports are one step: choose the program and term, upload, and clean files are saved straight away; otherwise the rows that need fixing are shown and the good rows can be imported. Student imports accept "BSA", "BS Accountancy" or the full program name, and the term written any usual way; the error messages say exactly what is wrong (e.g. "Last Name is missing.").
- Import history page: tabs per import type, 10 imports per page, each row with file name, date, row counts and result, Details (paged), Download login details and **Delete** (permanent, after confirming).
- "Rows that need fixing": a short summary of the most common problems first, then the rows 8 per page with each problem listed.
- Notifications are clickable (bell menu and Notifications page): they open the page they are about and are marked read.
- Every long list has page buttons (Previous / Page n of m / Next): also academic terms, backup history, import results, a company's interns, students' interest, the host table in analytics and the student's recommendations.
- Endorsements: with Include test data on, a letter can be uploaded for test students too.
- Student profiles → **Add student**: one student typed in (program, term, 6-digit Student ID, names, year level, e-mail, address), checked like an imported row; a new student gets the e-mail to set their password. `POST students/manual`.
- Student profile window redone: contact details, account state, preferred places and skills on top; then each semester with its full name, every requirement and its state (Approved, Waiting for review, Returned, Not submitted), the endorsement letter, moves between terms, and the internship (company, supervisor, dates, hours bar such as 152 of 400, both evaluations, why it ended).
- Program capacity on a company: a table of Program · Semester (full name, "Current" marked) · Slots · Taken · Left (Full when none), with Edit per row and Add program capacity. The capacity list now also returns the program code, term name and slots taken.
- Add student: the real current semester is chosen first (test terms only with Include test data on, marked "test data"); the term uses the full width; Student ID takes digits only (letters are dropped as typed, "4 of 6 typed"); names take letters only; Year level is a dropdown (1st to 5th year); a short list says what is still missing and the button works only when everything is right; X, Esc and Cancel close the window at once (new `FormModal` option `confirmDiscard`).
- Student import: a row with only part of the name (e.g. no Last Name) is always stopped; before, the name built at the check could let it through at Confirm.
- Internship progress → **Open records**: opens a window (instead of below the list) with tabs Daily time logs / Weekly journals / Evaluations. The top shows "152 of 400 hours done" with a bar, hours and days left, the status in words and dates like Aug 10, 2026. Time logs: totals (days recorded, hours certified, waiting, returned), filter tabs, a table (date, time in – out, break, hours counted, state such as Certified / Waiting for supervisor / Returned for correction with the reason), 10 days per page. Journals: "Week of Nov 12 – 18, 2026", a coloured state ("Waiting for your review", Approved, Returned, Draft), newest first, 5 per page. New: `TimeLogTable.tsx`, `Paged.tsx`.
- Agreements → **Edit agreement** (was "Edit agreement record") changes the actual file too: the window shows the current file, has "Replace with a corrected file" (PDF, Word, JPG or PNG, up to 10 MB; also for Active agreements and ones used by placements), and lists **Earlier versions** with who replaced each file and when (Download). Nothing is deleted. New: `POST moas/{id}/replace-document`, `GET moas/{id}/versions`, `GET moas/{id}/versions/{document}`; additive table `moa_document_versions`; audit `moa.document_replaced`. The first upload of a draft agreement works as before.
- Page headers: the semester and the buttons (Current term / History, Import history, Import Excel, Add ...) are on one line; when the buttons need two rows, the semester lines up with the first row. On phones they stack.
- Student import: a "Student Name" column next to separate Middle Name and Last Name columns (and no First Name column) is read as the first name, so files laid out Student ID | Student Name | Middle Name | Last Name import without "First Name is missing." Rows already read the old way are understood too (also a full name in that column: the middle and last name are taken out).
- All refresh buttons are removed (the round arrow icon on every page, and "Refresh backup history"). Pages update after each action as before; to see changes made by someone else, reload the page. The shared `RefreshButton` is gone. "Update recommendations" keeps its icon (it is an action, not a refresh).
- Student import: nothing is saved straight away any more. "Review and import N students" opens **"Are you sure you want to import this list of N students?"** with a table (Student ID, name, year, e-mail, what happens: new student gets an e-mail / has an account), 8 per page; **Yes, import** saves, **No, go back** keeps everything.
- Agreements: Import history and Import Excel are removed from the page. Agreement files are PDF only (also on the server). **Add Memorandum of Agreement**: upload the signed PDF; the reference (MOA No.), company, programs covered, effective and expiry dates are read from it and filled in (checked on all 10 BSA agreements: all correct). Then **"This is the agreement info. Are you sure you want to add it?"** shows Reference · Company · Effective / expiry · Status · Document; Yes adds the agreement and its PDF together in one step. A PDF without text (a scan) leaves the fields for typing. New: `POST moas/scan` (reads only, saves nothing), `AgreementPdfScan`, PDF accepted by `POST moas`; package `smalot/pdfparser` (approved).
- Endorsement letters: choosing the PDF reads it and ticks the students it names (by Student ID, or first and last name close together, e.g. "ABRENICA, Patricia Mae L."), only from the students that can be endorsed there; then **"Are you sure you want to endorse these N students?"** lists them before saving. Pictures (JPG/PNG) cannot be read; tick by hand. New: `POST hosts/{id}/endorsements/scan` (saves nothing).
- Requirements tracking: the semester, Current term / History and the two buttons are on one line in the page header.
- Host establishments: Add host fills in the next reference code (HTE-121 after HTE-120; it can be changed); a host created by the Excel import gets its file's HTE ID when free, otherwise the next code (before: a long IMP-... code). Latitude and longitude stay optional. New: `GET hosts/next-code`.
- Opportunities: the copy box reads "Reuse the opportunities of an earlier semester", with 1. Copy from (Choose a semester) → 2. Into this semester, and a **Copy opportunities** button; copies are drafts until published.
- Student profiles: new **Sort: Not activated first** (links expired, e-mail failed or never sent first; then links still waiting; activated accounts last).
- Contact number boxes (profile, company details, placement proposals, and the company form in /manage): numbers only, at most 11 digits. Letters, spaces and symbols cannot be typed; a pasted "+63 917 123 4567" becomes 09171234567. The note under the box still shows how it will be saved ("Saved as 0917 123 4567").
- Endorsement letters: the letter is matched against all the coordinator's students of the program (not only the chosen term). Numbers stuck to names ("1Kenneth R. Bual") are read. When the named students are in another term, the window switches to it and ticks them; when the letter is addressed to another company, it says so with "Switch to <company>". Student IDs in the letter that match nobody are listed.
- Semester dropdowns everywhere show "AY 2026–2027 · 1st Semester · Aug – Dec 18, 2026" (dates after a "·", no brackets). Every term the server sends carries `label_with_dates`.
- Import history: **Undo import** removes what a mistaken import added (enrollments, student records, accounts archived, companies, agreements, opportunities), newest first, only if nothing uses it yet; records in use are kept and listed with the reason. The import shows "Undone" and what was removed. Works for imports saved from now on. New: table `excel_import_records`, columns `excel_imports.undone_at/undo_result`, `POST coordinator-imports/{id}/undo`.
- Opportunities without required skills show "No required skills listed: matching uses only the title and tasks".
- Company page → **Supervisors** tab (coordinator, admin): list, **Add supervisor** (name and e-mail; the account is created, linked, and gets the e-mail to set the password), Re-send link, Remove from company (account kept; not while supervising interns there). New: `GET/POST hosts/{id}/supervisors`, `DELETE hosts/{id}/supervisors/{user}`.
- Semesters: Summer 2027 and "BSA test semester 2026" are archived (not part of the internship schedule; no students). The schedule shown is AY 2026–2027 · 1st Semester · Aug – Dec 18, 2026 (current), AY 2025–2026 · 2nd Semester · Jan – May 2026, AY 2025–2026 · 1st Semester · Aug – Dec 18, 2025. A company's capacity list leaves out archived semesters.
- The 10 students of the coordinator's list (Noel Andrew Sui Zafra ... Tristan Paul Gutierez Espinosa) are marked as test data (accounts, student records, enrollments, chats).
- "Test data" switch: every request now carries it. While it is on, what the coordinator adds (students and their accounts and enrollments, supervisors, companies, agreements, opportunities; by hand or by import) is saved as test data; with it off it is real. Actions on existing records are unchanged.
- Scanned PDFs and photos (JPG/PNG) of endorsement letters and scanned agreements are read with OCR (tesseract and poppler added to the backend image; the backend container was rebuilt).
- Supervisors tab: **Edit** (name, e-mail; a new e-mail on a not-yet-activated account gets a new link). `PATCH hosts/{id}/supervisors/{user}`.
- Add / Edit / Delete / Remove / View buttons all use the same outlined style.
- EA Bookkeepers R Us: address Khingchey Building, Rizal St., Tagum City; map pin on Rizal Street (OpenStreetMap).
- Endorsement letters: ticked students are listed first. Blurry scans and photos are read twice (as is, and enlarged, sharpened, higher contrast); names tolerate small reading mistakes and Student IDs common digit mix-ups (O/0, l/1, S/5, B/8). When the letter has a Student ID column, a student found only by name must have every part of the name in the letter, so no wrong student is ticked.
- Chat (InternMatch chat flow): besides the internship chats, **New message** (one-on-one) and **New group** (name, members; the creator is admin). Group settings: rename, add or remove members, make or remove admins, leave (a group always keeps an admin). Text, pictures and PDFs (up to 10 MB), reply to a message, times and day separators, "Sent / Seen / Seen by …" receipts, unread counts and notifications, search by person, group or message, filters All / Unread / Direct / Groups / Interns, "Show earlier messages" (50 at a time). Who may chat with whom follows the roles (student: coordinators and assigned supervisor; coordinator: students, supervisors, dean; supervisor: assigned interns and their coordinators; dean: coordinators); a supervisor is never in a chat with a student who is not their intern. Only members can read a chat; membership changes are written in the chat and in the audit log. Deans now have chat. The chat popup can be enlarged (list and chat side by side). New: table `conversation_members`; columns `conversations.type/name/created_by`, `chat_messages.kind/reply_to_id/document_id`; routes under `chat/`.
- Pending approvals → Places proposed by students: tabs New / In progress / Finished / Interest with counts, one short row per proposal (company, student, 6-step progress bar, status, Review), 6 per page; Review opens a window with details, steps and the actions.
- Notifications: one panel grouped Today / Yesterday / Earlier, an icon and label per kind (message, requirements, placement, evaluation, recommendations, account), unread dot, click the row to open, check button to mark as read.
- Test / real separation: checked every list (39) as coordinator, dean and admin with the switch off. Fixed: company and opportunity lists in import and placement settings, chat conversations and chat people, notifications, endorsement letters (test companies and test students hidden), recommendation batch reports (students marked test later are left out). From now on audit entries and notifications are test data when made by a test account, about a test record, or with the switch on; chats started with test people or with the switch on are test chats.
- Names of people (accounts, company contact person, "received by") are in title case: saved that way and shown that way ("rhea palomo omega" shows as "Rhea Palomo Omega"), and capitalized while typing. E-mail addresses, usernames and passwords are not changed. Stored names were not rewritten.
- Chat filter "Internship" is called "Interns".
- Marked as test data (approved by the coordinator): Rhea Palomo Omega (account, student record, enrollment, chat), 494 earlier audit entries about test records or by test accounts, and 2 notifications naming test students. Only the test-data mark changed. Rechecked all 39 lists as coordinator and admin with the switch off: no test record shows.
- **Dean approvals**: the coordinator's new page "Dean Approvals" (button **Ask the Dean**: internship extension, move a student to another term, student not continuing, placement list, Memorandum of Agreement, endorsement letter, or any other request; title, details, optional student and PDF). The dean's new page "Approvals": **Approve** or **Return with a note**; tabs Needs my approval / Approved / Returned / All, 10 per page. Both sides get a notification; every step is in the audit trail; a pending request can be withdrawn; test data stays apart. New: table `dean_approvals`, `DeanApprovalController`, routes `dean-approvals`.
- Test / real separation for every role: students and supervisors now have the Test data switch too (off = real data only). Test accounts always work inside the test data. Rechecked all lists as a real student and a real supervisor: no test record shows.
- Programs are listed BSA, BSCRIM, BSIT (then any other program), never alphabetically: dashboards, analytics, reports, dropdowns, filters, the admin and /manage lists, and the program label in the top bar.
- Speed: the development server prepares the app's code when it starts (Vite warmup), so the first page after a restart is not slower than a reload. Measured: a reload shows the page in 1.5–2.1 s; server answers for the pages take 12–250 ms.
- Charts on every dashboard: gradient bars with smooth growth, smoother lines with highlighted points, doughnuts that highlight the slice or legend row you point at with a share bar per item, animated ranked bars, number cards with a coloured icon badge, an accent line and a soft lift on hover. Same data and calculations.
- Speed: each role's screens are loaded only when opened (React.lazy per page section), so a page no longer downloads the code of every other screen. New local **fast mode** (`docker-compose.fast.yml`): the same address http://localhost:8080 serves the built app through Nginx (like production) instead of the development server. Measured reload: page title in 0.9 s, everything loaded in 1.5 s (development server: 1.6 s / 2.1 s, 249 files). Start: `docker compose -f docker-compose.yml -f docker-compose.fast.yml up -d`; back to the development server: `docker compose up -d`.
- New: `docs/UAT_TEST_GUIDE.md`, the step-by-step testing guide revised for the current system (current semester, active companies, new features, test/real separation for every role).
- Forms know your program: when you have only one program (and only one open semester), Program and Semester are filled in and shown as text instead of a dropdown (program capacity, advanced Excel import; a new agreement PDF that names no program gets yours).
- Test data switch decides for every account (test accounts too): off shows only real records everywhere; what a test account saves is still test data. Switching it on or off reloads the page's records at once (no browser refresh).
- Dean approvals are linked to the real record: a Memorandum of Agreement recorded as active waits for the Dean (saved as pending signature, sent with its PDF) and becomes Active when approved; an endorsement letter is sent on upload and counts for its students only after approval (corrected letters go back to the Dean); a semester's placement list is sent from Dean Approvals and Start deployment works only for placements in an approved list. Programs without a Dean wait for nobody; earlier agreements, letters and internships are unchanged. Extension / move / not continuing / other were removed (old requests stay visible). Starting a deployment without a supervisor now says so instead of failing.
- QA fixes: dates checked against Manila time (endorsement received date, weekly journal week, event attendance); students' pages no longer request coordinator-only data (no 403s); Monitoring Settings hides archived semesters; chat list clears when switching filters; agreement PDF reading treats tabs and wide gaps as cell breaks and reads codes such as UMTC-BSA-MOA-2026-999 even when glued to other words. BSCRIM required hours set to 540 (confirmed). The 9 copied test opportunities of the current semester got the 7 skills their descriptions name and slots equal to their company's capacity.

## 2026-12-04 - Import and Dean follow-up
- Student import: the header "Emails" (plural, and "E-mail") is now read as the e-mail column.
- Student import: a student already in the system whose name is written with a middle initial ("Noel Andrew S. Zafra" vs "Noel Andrew Sui Zafra") is treated as the same person and skipped, not blocked. Batch 3 preview: 19 new, 10 already imported, 0 errors.
- Dean Gina Fe G. Israel now covers BSCRIM as well as BSA and BSIT (audited; link table backed up first).

## 2026-12-04 - BSA coordinator questionnaire follow-up
- Recommendations: past internship results at each company (submitted evaluations of earlier interns there and of the company) count for half of the order; the skills match is the other half. Companies with no history get the average. Real students use real evaluations only. Cards and the coordinator review list show "Past results x.xx of 5".
- Company requirements on an opportunity: lowest year level accepted, "all pre-deployment requirements must be approved first", and qualifications shown to students. Students who do not meet them are not recommended or placed there.
- Meetings and company visits: coordinators record weekly meetings and visits (date, in person or online, notes) on each intern's monitoring page.
- Batch 3 BSA students imported as coordinator: 19 new (activation pending), 10 already in the system skipped.
- Coordinator recommendation review: each row shows required versus available skills ("Has 4 of 6 skills · missing: ...").
- The 10 current BSA opportunities (test records) carry the company qualifications from the Batch 3 workbook.

## 2026-12-04 - Dean approvals: documents
- Sending a placement list requires the list file (PDF, Excel or photo). Any request can carry up to 5 supporting files when sent, and more can be added while it waits (10 per request).
- The Dean can approve with a signed copy: for an agreement or letter it becomes the official file; the earlier file is kept (agreement versions, or "Earlier file (replaced)").
- A returned request has "Resend with corrected file": the corrected file replaces the record's file (earlier one kept) and the request goes back to the Dean in one step. It cannot be resent twice.
- Every request lists its files (placement list, supporting, signed, corrected, replaced) for both the Dean and the coordinator.
- Send to the Dean is now a typed request: "What to send" (typed) and "Supporting files" (required). The Agreement choice is removed; agreements and endorsement letters still reach the Dean automatically. Typed documents can be returned and resent with a corrected file.

## 2026-12-04 - Final Placement List (Dean approval)
- Coordinator: Final Placement List page with a batch selector, status (Not Submitted, Pending Dean Approval, Approved, Returned for Revision), Upload & Submit window (PDF, DOCX or XLSX up to 10 MB, optional notes), the Dean's remarks at the top when returned, and the version history. One pending list per program and batch; a returned list allows a new version; an approved list is locked ("Approved by ... on ...").
- Dean: Final Placement Lists with Pending Approvals and History tabs; each list opens with a PDF preview, download, coordinator's notes and version history; Approve (confirmation) or Return for Revision (remarks required).
- Admin: Final Placement Lists in the management area, view only.
- Files are on the private disk and downloaded only through the checked route. Submit notifies the program's deans; approve or return notifies every coordinator of the program (in the portal and by e-mail). Submit, approve and return are in the audit trail.
- Start deployment now needs an approved final placement list for the program and batch (placement lists the Dean approved earlier still count). "Placement list" was removed from Send to the Dean.
- Test students always see their own records, even with Include test data off (Noel and the other test student accounts saw an empty portal).

## 2026-12-04: Evaluations are due at the end of the semester

- Monitoring rule 7 no longer flags a missing supervisor evaluation while the semester (academic term) is still running. After the semester ends, the usual window (10 working days) plus grace (5 working days) applies.
- Test: `SpecMonitoringRulesTest::test_rule_7_evaluation_is_not_due_while_the_semester_is_running`.

## 2026-12-04: Student requirements per semester

- A student who was extended (one enrollment per semester) no longer sees identical tables stacked. The Requirements page opens on the current semester. A Semester picker shows another semester or "All semesters", and with all shown a Sort picks newest or oldest first. The Status filter and Search apply to every table shown.
- Each table is titled with its school year and semester, tagged "Current semester", "Extended to ..." or "Ended", and counts done and missing. Over semesters are view only (no Upload).

## 2026-12-08: Tick students for activation links, premium checkboxes, sample final placement lists

- Student Profiles (current term): students who are not activated get a tick box. "Select all N not activated" and "Send activation links" send a new one-time link to each ticked student after a confirmation. New endpoint `POST /api/v1/users/activation` (`user_ids`), same permission rules as the single send. Accounts already active, outside the sender's programs or without an e-mail are skipped and named. Test: `AccountActivationTest::test_ticked_students_get_links_and_the_rest_are_skipped_with_a_reason`.
- Every checkbox in the app uses one style: rounded square, brand-colour tick, a dash when only some are selected, hover glow, focus ring, dark mode, reduced motion.
- Test data: approved final placement lists for BSA AY 2025-2026 1st Semester (version 1 returned, version 2 approved), 2nd Semester and AY 2026-2027 1st Semester, each a PDF of that batch's test placements.

## 2026-12-08: Signatures, evaluation summary, time logs, monitoring settings, Dean approvals, map

- Evaluations (F-13050-010): the HTE supervisor adds a signature (draw or upload a picture) while filling in the form. After submission the UM OJT Coordinator countersigns from the evaluation window ("Sign as coordinator"). Both signatures print above the names on the form and on the PDF. The evaluator cannot set or replace the coordinator's signature. New route `POST placements/{placement}/evaluations/{evaluation}/sign` (coordinator or admin, submitted F-13050-010 only, audited as `evaluation.countersigned`).
- Evaluation window opens on a one-screen Summary (overall rating, each section with a 5-step bar and average, comments, signature status). The full printed sheet is on the "Printed form" tab.
- Time logs: totals, a "Next step" line for the viewer, logs grouped by week with weekly certified hours, and warning tags (weekend day, over 10 hours, waiting more than 3 days). Students now use the same view and can edit or correct a log that is not certified yet. The supervisor's certify screen is unchanged.
- Monitoring settings: alert rules shown as plain sentences in four groups, with changed values marked against the standard. Values and limits match `ProgressSummary::DEFAULTS` and the server validation. The evaluation rule states that nothing is flagged before the semester ends.
- Dean approvals: clickable count tiles, a type icon and coloured edge per request, "Waiting N days" badge, and a sent-to-decided timeline.
- Accessibility map: coordinators and admins pick a student under "Measure distance from" to see real distances. Without a pick the list says "No distance" instead of "Unknown".
- Data (no code): MOAs UMTC-BSA-MOA-2024-001 to 010 marked as real records with a Dean approval each. Test students received sample requirement files (149 submissions, test data only).

## 2026-12-08: Saved signatures (replaces drawing a signature on each form)

- Deans, HTE supervisors and practicum coordinators save one signature in My profile → My signature (draw or upload a picture). Replacing it needs a confirmation; documents already signed keep the version they were signed with. Students and admins cannot save one.
- Storage: table `user_signatures` (additive migration `2026_12_11_100000`). The image is encrypted with the app key on the private disk and checked against a SHA-256 hash when read. No API response contains the image; only `GET me/signature/image` returns it, to its owner, with `no-store`. No route takes another user's id.
- Applied automatically: the supervisor's signature when they submit F-13050-010; the coordinator's when they press Countersign; the Dean's when they approve a request in Dean approvals or a final placement list. The Dean's signature appears on a generated approval slip (`dean-approvals/{id}/slip`, `placement-lists/{id}/slip`) that names the approved file and its SHA-256 fingerprint. Uploaded files are not altered.
- On screen, forms show "Signed electronically · date" instead of the image; the image appears only inside generated PDFs.
- Removed: drawing a signature inside the evaluation form, and signature images sent by the browser (ignored by the server).

## 2026-12-08: Features common to all programs (from the coordinator interviews)

- Sidebar: "Memorandum of Agreement" is now "Agreements (MOA)" so it fits; Pending Approvals, Dean Approvals and Final Placement List have their own icons; the coordinator's Placement menu follows the work order (Student Profiles, Host Establishments, Agreements, Opportunities, Recommendations, Pending Approvals, Dean Approvals, Final Placement List).
- Reminders (`internmatch:send-reminders`, daily 07:00 Manila, bell only, never e-mail, once per item): requirement due within 3 days or overdue, no hours logged for 2+ working days, a returned time log, last week's journal missing, a visit or meeting tomorrow, the company evaluation in the last 7 days of the semester (students); the intern evaluation in the last 7 days of the semester (supervisors). `--dry-run` counts without sending; `INTERNMATCH_REMINDERS=false` turns it off.
- Reports: new "OJT terminal report" kind, one line per student: host, supervisor, dates, required and certified hours, outcome, supervisor rating (of 5), whether the supervisor and coordinator signed, and whether the intern evaluated the company.

## 2026-12-08: Evaluation re-editing and program features

- Evaluations: the person who filled in a form can open it from "View form" and edit it there ("Edit form" for a draft, "Edit again" for a submitted form until the coordinator countersigns). Submitting sends it to the practicum coordinator (bell notification). The coordinator can "Return for correction" with a reason until the internship is Completed; signatures are removed and the form must be signed again.
- Monitoring settings, Program features (per program and term, all off by default): report every week or every two weeks; health checks before deployment (medical, neuro-psychological, physical fitness; only Cleared or Pending is stored); areas to cover (for example the 4 HR areas).
- Student profiles: coordinators mark health checks Cleared or Pending, open the student's resume and see certificates and areas covered.
- My profile (students): upload a private resume (PDF, 5 MB) and list certificates such as TESDA NC II.
- Internship monitoring: "Areas covered" checklist (supervisor or coordinator updates it); 2-week reports when the program chose that. The OJT terminal report shows areas covered when the program uses them.
- Database: additive columns only (program_terms.program_features, student_enrollments.clearances, placements.rotation_areas_done, user_profiles resume and certificates).

## 2026-12-08: Map views, clearer program features, BSIT certificates

- Accessibility map: opens on "Deployed students" (active placements in scope only): each company at its registered coordinates, each deployed student's saved home (coordinators and admins only, never the Dean) joined to the company by a dashed line, and a list of deployed students with distance. "All establishments" shows every company in scope and keeps the student picker. Students: "My placement" (when deployed) or "Companies I can apply to".
- Monitoring settings: Program features moved to the top; each feature shows On/Off, its own "Switch on" button and where it shows up. Semester tabs are newest first.
- Matching: for BSIT (config internmatch.certificate_matching_programs, default BSIT) the student's certificate names are added to their matching profile; saving certificates refreshes it. Other programs are unchanged.

## 2026-12-08: Tidier layout, signing in one step, MOA view-only for supervisors

- MOA: HTE supervisors can view and download their company's agreement only. Adding, editing, uploading, archiving and deleting are for the practicum coordinator (and admin); the API enforces it.
- Signing: the Sign / Countersign button on an evaluation shows your saved signature and signs. If you have none yet, you draw or upload it right there; it is saved to My profile and the form is signed in the same step. A saved signature can be replaced any time (old signed documents keep the old one).
- My profile: My signature and Resume and certificates now sit under Account details in the main column, as compact rows with one status and one button each.
- Monitoring settings: one page with tabs (Program features, Alert rules, Evaluation rubric) and one Semester picker at the top.
- Accessibility map: view switch and search share one toolbar; the deployed view shows counts as chips and a legend dot for student homes.
- Program features: each feature has its own on/off switch. Switching one on opens a short window for that feature only (health checks come pre-ticked); switching off asks once. Fixes the old "Switch on" button, which opened one form with nothing selected.
- Endorsement letters: test students get the same "Upload endorsement letter" button on the Requirements page (Test data switch on). A test company now offers the real semester too, for test students only (Batch 3 sits in the real semester); real students can never be put on a test company's letter.

## 2026-12-08: No duplicate resume, Monday formation (BSCRIM only)

- My profile (students): the resume upload is removed because every program already asks for the Resume under Requirements. The card is now "Certificates" only. Student profiles (coordinator) no longer show a separate resume line. The profile resume API routes are removed; the database columns stay (additive, empty).
- Monday formation (BSCRIM only, config internmatch.formation, default program BSCRIM, 6:00 AM, UM Tagum College (UMTC)): interns attend formation every Monday before going to their company; Mondays that are holidays are skipped. No other program is affected.
  - My Internship (student): "Monday formation" card with the rule, the next Monday and recent attendance. The supervisor sees a one-line note on the intern's page.
  - Internship progress (coordinator of BSCRIM): "Monday formation" card with a date picker, counts and "Record attendance" (Present, Late, Absent, Excused, optional note). Absent students get a bell notification.
  - Reminders: the day before formation the intern gets "Formation tomorrow"; the supervisor is told once per placement.
  - Database: new table formation_attendances (additive). Backup 20261208T020609Z-f691a964 was taken first.

## 2026-12-08: BSCRIM Batch 2 test data (540 hours), drug test clearance, dashboard endorsement fix

- Health checks: "Drug test" added to the program clearance list (Program features).
- BSCRIM Batch 2 (AY 2025-2026 Second Semester) imported from the coordinator's folder with `internmatch:import-bscrim-batch` (dry run unless --apply). The 9 companies are real records; everything else is test data: 40 students, 8 MOAs (plus one labelled internal test MOA for the school-run site HTE-CR-009, which has no MOA in the source), 9 test supervisors, 9 opportunities, weekly placements with verified time logs, journals (with the students' weekly report PDFs), monitoring records, supervisor (F-13050-010) and HTE (F-13050-026) evaluations, and 9 approved endorsement letters. Backup 20261208T025936Z-db6b349e was taken first.
- 540 hours (corrected 9 Dec): Batch 1 (AY 2025-2026 1st Semester) and Batch 2 are the same 40 students, 270 hours each. `internmatch:import-bscrim-batch --batch=1` adds Batch 1's rotation weeks (Oct-Dec 2025, from the students' weekly report PDFs) to the same student records as Batch 2, so each student has 540 certified hours over the two semesters. The earlier made-up second rotation (weeks 9-16, Mar-May 2026) was removed and the Batch 2 values it changed were restored from the workbook. Backup 20261208T191824Z-b349b879 was taken first.
- BSCRIM Batch 3 (AY 2026-2027 1st Semester, in progress): `--batch=3` sets BSCRIM up as a REAL program in the current semester (540 hours, Resume, Application Letter, Institutional Requirements, Endorsement Letter, four health checks) with 42 TEST students. Weeks 1-6 are completed with hours, journals and evaluations; week 7 (Dec 7-12) is the active placement, with Monday Dec 7 logged and waiting for the supervisor; week 8 is left for the coordinator to assign (one open placement per student). Two students are not placed yet (eligibility pending). Two students got the same generated e-mail as different Batch 1/2 test students; their new accounts use the e-mail with the student number added. The real schedule has 7 platoons (ALPHA to GOLF) and 8 stations, so one station is Vacant each week (the red bottom row of the schedule image). Group HAWK appears only in the test workbook and is test data, not a real 8th platoon. TCPD in the schedule means TCPS.
- Student dashboard: the checklist now shows the Endorsement Letter as Approved when an approved coordinator letter covers the student (it showed "Not submitted" before, for every program).
- My Internship (students): opens the placement the student is on now (rotation programs have one placement per week), else the latest one, instead of the first in the list. Staff screens are unchanged.
- The internal test MOA for the school-run site (HTE-CR-009, "MOA not applicable" in the source) now runs to 2030 so it no longer shows Expiring.
- BSCRIM source workbooks revised to the 540-hour requirement (user request, 9 Dec): Required Internship Hours and monitoring Required Hours are 540 in all three batches; "270-hour practicum" now reads "540-hour practicum (two semesters)"; Batch 1 ends Ongoing at 270 of 540 and Batch 2's running hours continue from 270 to 540. The zips in FINAL DATA/BSCRIM were updated; the originals are kept beside them as *_original_270h.zip. The system records were synced the same way (backup 20261208T195930Z-c00ae219). Interns do half-day duty (6 h), so one 8-week platoon rotation is 270 hours and 540 takes two rotations.

## Hours plan, station rotation and platoons (Dec 9, 2026)

- Hours plan for every program (`HoursPlan`): rendered hours from certified time logs, "324 of 540 hours - 216 hours left", projected finish date (today + hours left / hours per day duty days, skipping non-duty days and holidays) and an On Track (green), At Risk (amber) or Completed (blue) badge with text. Shown on Internship progress (coordinator), My Internship and the student dashboard.
- Monitoring settings, new tab Hours and duty (per batch): duty days, hours per duty day, duty time, batch dates, extra non-duty days. Station rotation programs (BSCRIM) also get the UM Training phase (counts toward required hours by default, with a note that turning it off can make the required hours unreachable) and class name and code (CL YY-NN). Batches without settings keep Monday-Friday and the daily hour limit, so BSA/BSIT behaviour is unchanged until a coordinator saves settings. Saving Program features keeps these settings.
- When a batch has settings, the "cannot finish" alert uses the batch end date, not the weekly placement end.
- Internship progress, Station rotation card (BSCRIM only, `internmatch.rotation.programs`): Generate Rotation in 5 steps (Dates, Station order, Starting stations or an Excel file, Preview with editable cells, Save), Add cycle, Regenerate, Delete (with confirmation), Platoon members. Weeks as rows, platoons as columns, the current week highlighted, one colour per platoon, the Vacant station each week, platoon At Risk warnings from the platoon average. Problems are listed in plain words (for example "Week Nov 16-21: TCPS has no platoon and TCPD is not a known station.") and never fixed automatically. No rotation is seeded.
- Stations keep a code and an editable full name; the 8 BSCRIM full names given by the coordinator only pre-fill when a known code is typed. A station can be split by sex: TCJ sends male interns to the Male Dormitory and female interns to the Female Dormitory; the platoon stays one entry in the table.
- Students: new Sex field (Male / Female), set in Platoon members. Filled for the 82 BSCRIM test students from the "Sex" column of the test workbooks; the BSCRIM importer now stores it.
- Student view: "This week: Tagum City Jail - Female Dormitory, 6:00 AM - 12:00 PM" (or "UM Training" during the UM Training phase).
- Data: BSIT current batch required hours 400 to 486 (program term and its one enrollment), Mon-Fri, 8 hours a day (approved). Test batch BSCRIM-B2: class SANDAKILAB (CL 25-02), Mon-Sat, 6 hours, 6:00 AM - 12:00 PM.
- Migration `2026_12_14_100000_create_rotation_tables` (additive): `rotation_stations`, `rotation_platoons`, `rotation_assignments`, `students.sex`, `student_enrollments.rotation_platoon_id`.
- Real BSCRIM Batch 3 (approved): Hours and duty saved: Mon-Sat, 6 hours, 6:00 AM - 12:00 PM, Aug 10 - Dec 19, 2026, UM Training Aug 10 - Oct 24 (counts toward 540), class SINAGDANGAL (CL 26-01). Monday formation is not part of duty hours.
- Test supervisor accounts (test data, `.test` e-mails that cannot receive mail): Brenda P. Anoñuevo (UM Tagum College), Ramon D. Villanueva (Tagum City Jail - Male Dormitory), Liza M. Robles (Tagum City Jail - Female Dormitory). The two dormitory names are made up for testing.

## Semesters stay current until the next one begins; automatic openings (2026-12-27)

| File | Change |
|---|---|
| `backend/app/Console/Commands/AdvanceTerms.php` | Replaces `internmatch:close-ended-terms`. A semester closes only when the next semester of its environment (real or test) has begun. The latest begun semester is reopened if an earlier run closed it, unless closed by hand (audit `academic_term.availability_updated`). Each change is written to the audit trail. |
| `backend/routes/console.php` | Daily `internmatch:advance-terms` at 00:10; hourly `internmatch:sync-openings`. |
| `backend/app/Services/AutoOpenings.php` | `carryForward()`: a semester that has begun and has no company slots receives the slots of the most recent earlier semester of the same environment (active companies only). Semesters with any slots are never changed. Audit `company_slots.carried_forward`. |
| `backend/app/Console/Commands/SyncAutoOpenings.php` | Carries slots forward, then syncs automatic openings. |
| `backend/tests/Feature/AdvanceTermsTest.php`, `AutoOpeningsTest.php`, `TermHistoryAndDeploymentRulesTest.php` | Cover the new rule and carry-forward. The end-date test was removed because it encoded the old rule. |

Applied to live data on 2026-12-27: the real semester "First Semester" (ended 2026-12-18) and the test semester "First Semester" were reopened as current. Eleven of the 15 automatic openings in the real semester were brought up to date with their companies' current details; the sync had skipped them while the semester was closed. Records were not deleted.

## Practicum Coordinator has administrator access (2026-12-27)

The Practicum Coordinator now holds the administrator's permissions for system work. The coordinator sidebar is unchanged. The admin screens are reached from one "Administration" card at the bottom of the coordinator dashboard (`frontend/src/components/im/CoordinatorDashboard.tsx`), and the coordinator routes (`frontend/src/pages/coordinator.tsx`) render the existing admin pages. The Roles & permissions table (`frontend/src/pages/admin.tsx`) now lists the coordinator for accounts, academic records and system management, matching `backend/app/Enums/Role.php`.

| Area | Change |
|---|---|
| `backend/app/Enums/Role.php` | Coordinator adds `ManageSystem`, `ManageAccounts`, `ManageAcademicRecords`. |
| `backend/app/Http/Controllers/BackupStatusController.php`, `BackupRestoreController.php`, `ChatController.php` | Backup and chat-availability checks use `ManageSystem` instead of the Admin role. |
| `backend/app/Http/Controllers/AccountController.php`, `AccountAccessController.php`, `backend/app/Policies/UserPolicy.php` | Only an administrator can create, promote to, or edit an administrator account. |

Unchanged on purpose: coordinators still see only their assigned program's students for student imports and account activation, and the audit trail stays limited to their programs. Program-level records (requirements, monitoring rules, program features, rotation schedules, enrollments, program edits) stay limited to the coordinator's assigned programs; the administrator bypass in those checks is now administrator-only. Global admin screens (overview, system settings, academic terms, accounts, backup, chat availability) are open to coordinators.

Tests: `backend/tests/Feature/CoordinatorAdministrationTest.php` (new); `BackupStatusTest`, `BackupRestoreTest`, `RecordArchiveTest` and `AdminReferenceWorkspaceTest` updated for the coordinator's new permissions. Full backend suite: 574 passed, 1 skipped.

## Role testing against the manual and practice model retraining (2026-12-27)

Batch 4 data was used in a separate copy of the system, as Practicum Coordinator, Student, Dean and Supervisor.

| Area | Change |
|---|---|
| Coordinator settings | The recommendation learning page no longer crashes. |
| Excel import | More column names recognised, large workbooks accepted, values that sheets agree on are filled in, activation e-mails sent in the background. |
| Judgments | A judgment follows the student and opportunity, so it is not lost when the recommendations are updated; the newest one is shown and used. |
| Skills | Compared by name, so a skill recorded twice is not shown as missing. |
| Evaluations | Several supervisors submitting at once no longer causes an error. |
| Reports | Long PDF reports work (up to 3,500 rows; CSV or Excel above that). |
| Recommendations | When the AI service is off, the message says so and the saved list stays. |
| Learning model | New input: skill overlap. Labels refused for agreement or slots are left out. Practice model retrained; real students still use similarity, then distance. Details: `ai-service/ml/README.md`. |
| Phone layout | Sideways overflow fixed. |
| Preview banner | The "Development preview" line was removed from every page. |
| Skills | A skill recorded without a level counts as a skill the student has (imported students showed "Has 0 of 5 skills"). |
| Recommendations | Real data shows how real students are ranked (skills, then distance) and no longer shows "Test mode". A list made after a student was placed says so. When every internship has ended, the student is told that. |
| Names | Letters typed as web codes in a workbook (`&#241;`) are read as letters (ñ). |
| Supervisors | Two coordinators adding a supervisor at the same moment no longer causes an error. |
| Recommendations | Grouped by company: the skills it needs, its slots and agreement, then the batch of students who fit it best. Suitable, Not suitable and Unsure are buttons beside each student. Works for current and past semesters. |
| Pending Approvals | A placed student shows the company and the real status (Pending, Approved, Active or Completed). The note no longer says to start an internship that already ended. |
| Lists over several pages | Records saved in the same second keep one order, so none is repeated or left out between pages (Dean Approvals, monitoring, accounts, companies, imports, notifications). |
| Test data | Batch 4 sample files (BSA 50, BSIT 60, BSCRIM 196 students; AY 2024-2025, 2nd Semester) are in Test data only. Turn on the Test data switch and choose History. |
| AI Matching Model | New page under Insights (coordinators): active or not, judgments, precision, recall, F1-score and the curve of the model. Real data and Test data never mix. Data: `GET /api/v1/matching-model`. |
| Weekly Accomplishment Report | Met without a file when every week worked has an approved weekly report (`WeeklyReports`). A file that was sent is still judged on its own. |
| Pending Approvals | No longer hidden behind "Loading" while the student proposals part is still loading. |
| Recommendations, Pending Approvals | After a judgment, the message says when a student already has a company and nothing needs approval. When every student is placed, Pending Approvals says so. |
| Dean Approvals | Student names on an endorsement letter show once. A note typed by the coordinator still shows. |
| Final Placement List | Says in one line where the list is and what to do next, and shows the list on the page. The table of versions appears only when more than one was sent. |
| Recommendations | Check suggested answers: the system suggests Suitable or Not suitable for every student of a company; the coordinator changes any and confirms. Confirmed answers show ticked with the name and date. Nothing is saved before confirming. `POST /api/v1/recommendation-reviews/confirm`. |
| Approvals (Dean), Dean Approvals (coordinator) | Final placement lists still waiting are listed at the top, with a link to the page where they are approved or returned. |
| Agreements (MOA) and other pages that show the end date | In-campus training shows "No expiration", and "Not needed" for the document. |
| AI Matching Model | In real data the model learns from the final placement lists of BSA and BSIT (`MATCHING_LABEL_SOURCE=final_list`; set `judgments` to learn from coordinators' answers). The page says so and shows results by program. Real and test models are installed side by side. Judgments can be set aside: kept, but not counted. |

## 2026-12-28: Requirements of completed students

- Requirements tracking marks students whose internship is completed.
- A completed student in a semester without a requirement list is counted under Complete, not under "Student still has to submit".

## 2026-12-28: Learning from coordinator judgments

- `MATCHING_LABEL_SOURCE` is now `auto` by default: the real model learns from coordinator judgments once training can use 30 suitable and 30 not suitable ones, and from the final placement lists until then. `ml:retrain --if-new-judgments` runs daily at 01:30.
- Recommendations: **Judge students one by one** replaces "Check suggested answers". The suggestion is shown only after the answer is saved, and the server accepts one answer at a time.
- AI Matching Model shows how many judgments count so far.

## 2026-12-28: Fixes from the Alpha retest

- Skills: real students and coordinators are offered real skills only; test skills show only in Test data, and each name is listed once.
- Phone: the similarity score tip and the semester line wrap, so no page is wider than the screen. On Recommendations the score is under the company name.

## 2026-12-29: AI Matching Model page

- One screen without scrolling on a computer, in plain words. A coordinator sees only their own program.
- New main result: how often the student's real company is in the AI's first 3 suggestions, beside plain guessing. It is measured with each student left out of training and saved with the model (`top3`, `top3_guess`, `top3_students`).
- Precision, recall and F1 are unchanged. The curve is the installed model's, drawn for the average match of the program; the AI service sends `inputs` for this, so nothing is trained again.
- BSCRIM: the page says it is placed by station rotation and shows the numbers that explain it.

## 2026-12-29: Judging by batch, and the BSCRIM model page

- Recommendations: **Judge this batch** replaces "Judge students one by one". Five students at a time, no scrolling, one switch each, already set to the system's suggestion, then **Next** and, at the end, **Save**. Closing early asks whether to save the students already checked. The server accepts at most five at once, and each answer records whether the suggestion was kept or changed. AI Matching Model says how many were only kept, because the score then partly repeats the suggestion. Without needed skills, the suggestion uses the student's 3 best matches.
- AI Matching Model, BSCRIM: shows how many students are assigned to each station, on one screen.

- BSCRIM has its own AI model, apart from the BSA and BSIT one. It learns only from the BSCRIM coordinator's judgments, needs 30 suitable and 30 not suitable, is used only if it ranks better than skills match alone, and trains by itself at night (`ml:retrain --if-new-judgments`; by hand: `ml:retrain --rotation`). The weekly rotation still places the students.
- AI Matching Model, BSCRIM: shows how many judgments it has so far, then the same graph and scores as other programs.
- Recommendations: a list saved before the company's skills were recorded now compares with the skills recorded today. For BSCRIM the suggestion goes by skills only, because the rotation sends students to almost every station.
- Recommendations: the "Ranked by" card is gone once the coordinator's programs have 30 suitable and 30 not suitable answers.
