# InternMatch – Step-by-Step Manual Testing Guide (UAT)

Revised 2026-12-06 to match the system as it is now. Record every result in `docs/UAT_CHECKLIST.md`
(section 8 below). Do not mark a test PASS until you have seen the expected result yourself.

---

## 1. System access

| What | Address | Who |
|---|---|---|
| Main application | http://localhost:8080 | Student, Practicum Coordinator, HTE Supervisor, Dean, Administrator |
| Management panel (Filament) | http://localhost:8000/manage | Administrator |
| Test mailbox (all e-mails the system sends) | http://localhost:8025 | Everyone (activation links, notices) |

Sign-in: e-mail **or** 6-digit Student ID, and password. New accounts never receive a password: they get an
e-mail link to set their own.

---

## 2. Initial setup (once)

1. Start the system: `docker compose up -d`. Wait about one minute.
2. Open http://localhost:8080 and http://localhost:8025 to confirm both respond. The first page after a start can
   take a few seconds; later reloads should show the page in under 3 seconds.
3. Use only fictional people and test e-mail addresses (for example `test.student1@example.test`).
4. Turn the **Test data** switch ON (top bar) before creating anything. Keep it ON for the whole test, except in
   the separation tests (section 6, T-ISO).
5. Use a normal window and a private/incognito window to act as two people at once.
6. If a page looks outdated, press **Ctrl + F5**.

### What the Test data switch must do (checked in section 6)
- Everything created or imported while the switch is ON is test data.
- With the switch OFF, test records are hidden everywhere (lists, dropdowns, dashboards, chat, notifications).
- Turning it back ON shows them again.
- Every role has the switch. Test accounts (the sample students and staff) always see the test data.

---

## 3. Setup verification (before placement tests)

Current semester: **AY 2026–2027 · 1st Semester · Aug – Dec 18, 2026** (the only open semester).
The two earlier semesters (AY 2025–2026 1st and 2nd Semester) are closed and appear under **History**.

> Removed from the old guide: "BSA Test Semester 2026" (archived, not part of the schedule) and companies
> HTE-105 … HTE-120 (archived). Do not look for them.

Check, and write down anything missing as **BLOCKED – configuration**:

| # | Check | Where | Current state (2026-12-06) |
|---|---|---|---|
| S1 | Required hours per program | Admin → Programs & Curriculum | BSA 400 h, BSIT 486 h, **BSCRIM not set** (set it before testing BSCRIM). BSCS is inactive: do not test it. |
| S2 | Program linked to the current semester | Admin → Academic Terms / Coordinator → Monitoring Settings | Check per program |
| S3 | Companies with an **active agreement** | Coordinator → Memorandum of Agreement | 10 active companies (DAE-HTE-001 … 010), 10 active agreements |
| S4 | Each company has a **supervisor** | Company → **Supervisors** tab | Check; add one with **Add supervisor** if missing |
| S5 | Each company has **program capacity (slots) for the current semester** | Company → **Program capacity** | **None yet** – add capacity for the companies you will use (see T-C7). Without it, no placement can be approved. |
| S6 | At least one **published** opportunity with tasks, required skills and slots | Coordinator → Opportunities | 11 published opportunities in the current semester (test copies) |

Do not start placement tests (section 4, steps 8–13) until S1–S6 are met for the program you test.

---

## 4. End-to-end workflow

Do the steps in order. Steps 4–6 may be done in any order, but skills (step 5) must exist before step 7.

| Step | Role | Action | Expected result |
|---|---|---|---|
| 1 | Coordinator | Student Profiles → **Import students**. Click **Excel template**, fill 2 fictional students (6-digit Student ID, First/Middle/Last name, e-mail, program BSA or "BS Accountancy", year level). Choose **AY 2026–2027 · 1st Semester** and upload. | Rows are checked automatically. **Review and import N students** opens **"Are you sure you want to import this list?"** with a table. Nothing is saved until **Yes, import**. A "Student Name" column next to Middle/Last Name is read as the first name. |
| 1A | Coordinator | Student Profiles → **Add student**: type one student by hand. | Student ID accepts digits only (6), names accept letters only and are capitalized ("rhea palomo" → "Rhea Palomo"), the current semester is chosen first. Saved student appears in the list. |
| 2 | Student | Open http://localhost:8025. | One activation e-mail per new student. |
| 3 | Student | Open the link, set a password, accept the privacy notice. Sign in with the Student ID, then with the e-mail. | Account active; the Getting Started checklist shows. Both sign-ins work. |
| 4 | Student | Profile: contact number, home location, travel distance, up to 3 preferred places. Save. | Contact number takes **digits only, at most 11** (letters cannot be typed); a pasted `+63 917 123 4567` becomes `09171234567`; the note shows "Saved as 0917 123 4567". |
| 5 | Student | Competencies: add skills with levels. | Each skill shows under Your Skills with its level. |
| 6 | Student | Requirements: upload Resume, Application Letter, Institutional Requirements. | Status Pending. The Endorsement Letter has no upload button for students. |
| 6A | Coordinator | Requirements: approve one document, return another with a reason. | Student sees Approved and Returned (with the reason) and can upload a replacement. |
| 7 | Student | Recommendations → generate; then Opportunities. | Opportunities in match order (Rank and similarity score), using the saved distance and preferred places. Opportunities without required skills say "No required skills listed". |
| 7A | Student (optional) | My Internship → **Propose a place**. | Student sees "Waiting for your coordinator". Coordinator: Pending Approvals → **Places proposed by students** → tab **New** → **Review** → Approve / Ask for more information / Decline. |
| 8 | Coordinator | Upload the **endorsement letter** (Requirements → Upload endorsement letter, or the company page). Choose the company and semester, then the PDF. | The letter is read: students named in it are **ticked and listed first**. If they are in another semester, the window switches to it; if the letter names another company, a warning offers **Switch to …**. Then **"Are you sure you want to endorse these N students?"** lists them. After **Yes**, their Endorsement Letter becomes Completed; others stay Not yet submitted. |
| 9 | Coordinator | Pending Approvals → approve the placement. | The placement shows on the student's My Internship. |
| 10 | Coordinator | Internship Progress → **Open records** → Start deployment. | Blocked with the missing items while documents are not approved; once eligible, it starts. Student can add time logs and weekly journals. |
| 11 | Supervisor | Assigned Interns → the student → Hours: certify one log, return another with a reason. | Certified hours add up; the returned log shows its reason. Coordinator's **Open records** shows the logs table (Certified / Waiting / Returned). |
| 12 | Supervisor | Evaluate → complete and submit. | Saved; visible to the coordinator and the student. |
| 13 | Coordinator | After the required hours: certify hours, end deployment. | Placement Completed; the internship chat becomes read-only. |
| 13A | Coordinator | With a second student: end a deployment early with a reason; later place again or **Extend internship**. | Certified hours are kept; remaining hours show; the next placement adds to the earlier hours. |
| 14 | Dean | Executive Dashboard, Host Establishments, Analytics, **Approvals**. | Numbers match the test records (switch ON); programs listed **BSA, BSCRIM, BSIT**; endorsement letters read-only. |
| 15 | Admin | Dashboard, User Accounts, Audit Trail. | The actions done in this test appear in the audit trail (test actions only with the switch ON). |

---

## 5. Feature tests added since the last guide

| # | Role | Action | Expected result |
|---|---|---|---|
| T-I1 | Coordinator | Import history (link next to every Import button): open **Details**, then **Undo import** on a test import. | Undo removes what that import added if not used yet; anything already used is kept and listed with the reason; the import shows "Undone". Only imports made from 2026-12-04 can be undone. |
| T-I2 | Coordinator | Import history → **Delete** an import. | Asks first; the history entry is gone; the students it added stay. |
| T-I3 | Coordinator | Host establishments → Import Excel → **Fill in the Excel template** → import a new company without an HTE ID. | Saved straight away when there are no errors; the company gets the next code (e.g. HTE-121); latitude/longitude may be empty. |
| T-C1 | Coordinator | Memorandum of Agreement → **Add Memorandum of Agreement** → choose a PDF. | Reference, company, program and dates are read and filled in; **"This is the agreement info. Are you sure you want to add it?"** table; saved with its PDF. Word/images are refused (PDF only). Import Excel and Import history buttons are not on this page. |
| T-C2 | Coordinator | Open an agreement → **Edit agreement** → Replace with a corrected PDF. | New file shown; the old one under **Earlier versions** (who and when), downloadable. |
| T-C3 | Coordinator | Opportunities → **Reuse the opportunities of an earlier semester** → choose a semester → Copy opportunities. | Copies appear as drafts; a message says how many were copied or why none were. |
| T-C4 | Coordinator | Company → **Supervisors** tab: Add supervisor (name, e-mail), Edit, Re-send link, Remove. | Account created and linked; activation e-mail in the mailbox; Remove keeps the account and is refused while the supervisor has interns there. |
| T-C5 | Coordinator | Add host → check the code box. | Next code filled in (HTE-121 …), can be changed. |
| T-C6 | Coordinator | Student Profiles → a student's name. | Profile window: contact, account, skills; per semester: requirements with states, endorsement, internship with hours bar and evaluations. |
| T-C7 | Coordinator | Company → **Program capacity** → Add program capacity. | Table Program · Semester (full name) · Slots · Taken · Left; Edit per row. |
| T-C8 | Coordinator | Student Profiles → History → Move to next term / Not continuing; current term → **Sort: Not activated first**. | Moved student appears in the chosen term; not-activated students listed first. |
| T-D1 | Coordinator → Dean | **Dean Approvals → Ask the Dean** (try an extension and an "Other request" with a PDF). Dean: **Approvals** → Approve one, **Return with a note** the other. | Dean is notified; coordinator sees Approved / Returned with the note; a waiting request can be withdrawn. |
| T-H1 | Any | Chat (top bar): **New message**, **New group** (rename, add/remove member, make admin, leave), send text, a picture, a PDF, **Reply**, search, filters (All, Unread, Direct, Groups, Interns), **Enlarge**. | Only allowed people can be chosen (student: coordinator and own supervisor; supervisor: own interns and their coordinator; dean: coordinators). "Seen" / "Seen by …" shows; older messages load with "Show earlier messages". |
| T-N1 | Any | Notifications (bell and page). | Grouped Today / Yesterday / Earlier; clicking opens the related page and marks it read. |
| T-U1 | Any | Every list page. | Previous / Page n of m / Next where a list is long. Semester dropdowns read "AY 2026–2027 · 1st Semester · Aug – Dec 18, 2026". Add / Edit / Delete / View buttons look the same. No refresh buttons. |

---

## 6. Test / real data separation (T-ISO)

| # | Role | Action | Expected result |
|---|---|---|---|
| T-ISO1 | Coordinator | Switch ON: add a student "Test Isolation One". Switch OFF. | The student is not in Student Profiles, dropdowns, dashboards, chat or notifications. |
| T-ISO2 | Coordinator | Switch ON again. | The student is back. |
| T-ISO3 | Dean, Admin, Supervisor, Student (real accounts) | Switch OFF on every page. | No test record anywhere (e.g. no test companies, test students, test opportunities). |
| T-ISO4 | A test student account | Sign in. | Sees their own test records (test accounts always work in test data). |

---

## 7. Role-based page check

Open each page with the matching account: it loads, shows correct data, and its buttons work.

- **Student:** Dashboard · Competencies · Opportunities · Recommendations · My Internship · Requirements · Accessibility Map · Inbox (chat) · Notifications · Profile
- **Practicum Coordinator:** Dashboard · Recommendations · Pending Approvals · **Dean Approvals** · Student Profiles (Current term / History) · Host Establishments · Memorandum of Agreement · Opportunities · Internship Progress · Monitoring Settings · Requirements · Evaluations · Analytics · Accessibility Map · **Import history** · Inbox · Notifications · Profile
- **HTE Supervisor:** Dashboard · Assigned Interns · Attendance & Hours · Evaluations · Company Profile · Internship Opportunities · Memorandum of Agreement · Inbox · Notifications · Profile
- **Dean:** Executive Dashboard · **Approvals** · Program Performance · Host Establishments · Placement Equity · Analytics · Accreditation Reports · Export Data · Audit Trail · **Inbox** · Notifications · Profile
- **Administrator:** Dashboard · Students · User Accounts · Roles & Permissions · Student Import · Host Establishments · Opportunities · Memorandum of Agreement · Programs & Curriculum · Monitoring Settings · Academic Terms · Chat Availability · Notifications · Audit Trail · Backup & Recovery · System Settings (incl. Recommendation learning) · Management panel (/manage)

### On every page, check
1. Test data switch separates test and real records.
2. Dropdowns show real options; semesters show the full name with dates; programs in the order BSA, BSCRIM, BSIT.
3. Windows close with **X** and **Cancel**.
4. Loading shows without broken layout; a reload shows the page in under 3 seconds.
5. Tables, filters, search, sorting and paging work.
6. Forms check required fields; number fields refuse letters; names are capitalized.
7. Success and error messages are correct.
8. No blank pages or wrong destinations.
9. Data is the same after a browser refresh.
10. People cannot open pages or do actions outside their role.
11. A change by one person shows correctly for the others involved.
12. Nothing is duplicated or lost.

---

## 8. Recording results

Write every test in `docs/UAT_CHECKLIST.md` with: test number · role · page · action · expected result ·
actual result · **PASS / FAIL / BLOCKED / NOT TESTED** · screenshot or error text.

Rules:
1. Actually perform each test; reading the code is not a test.
2. Check the screen, what was saved, and that other roles see it correctly.
3. Never invent results.
4. Do not change real data; test only with the switch ON.
5. Never skip a failed or blocked test silently.
6. For a defect: find the cause, fix it (when allowed), and run the test again.
7. Keep working features working.
8. PASS only after seeing the expected result.
9. Say whether a problem is the program, the setup (e.g. no capacity), or the test computer.

## 9. Final UAT report

1. Total tests run. 2. Number PASS / FAIL / BLOCKED / NOT TESTED. 3. Defects by severity. 4. Causes and fixes.
5. Tests run again after fixes. 6. What was not verified. 7. Overall assessment.

Do not say InternMatch passed UAT unless every required test was run and its result seen.
The Getting Started checklist already exists; it is not a missing feature.
