# InternMatch – Step-by-Step Manual Testing Guide (UAT)

Revised 2026-12-28 to match the system as it is now. Record every result in `docs/UAT_CHECKLIST.md`
(section 8 below). Do not mark a test PASS until you have seen the expected result yourself.

---

## 1. System access

| What | Address | Who |
|---|---|---|
| Main application | http://localhost:8080 | Student, Practicum Coordinator, HTE Supervisor, Dean, Administrator |
| Management panel (Filament) | http://localhost:8000/manage | Administrator |
| Test mailbox (all e-mails the system sends) | http://localhost:8025 | Everyone (activation links, notices) |

Sign-in: e-mail **or** 6-digit Student ID, and password. New accounts never receive a password: they get an
e-mail link to set their own. The sign-in page has a **Test data** switch (OFF by default): OFF signs in to a
real account, ON to a test account (a test and a real account may share an e-mail or Student ID). The same switch
is on the Forgot password page. The management panel (/manage) signs in real accounts only.

From another laptop on the same Wi-Fi, use `http://<this PC's IP>:8080` (find the IP with `ipconfig`,
"Wi-Fi IPv4 Address"). Sign-in works from private network addresses only.

Demo accounts (the passwords are no longer `password`; ask the administrator for the current ones):

| Role | E-mail |
|---|---|
| Student | student@example.com |
| HTE Supervisor | supervisor@example.com |
| Dean | dean@example.com |
| Administrator | admin@example.com |

**New page names for the coordinator (2026-12-29).** The steps below use the old names. Student Profiles = **Students**; Host Establishments = **Companies**; Agreements (MOA) = **Agreements**; Opportunities = **Openings**; Accessibility Map = **Map**; Recommendations = **AI suggestions**; Pending Approvals = **To approve**; Final Placement List = **Final list**; Dean Approvals = **Sent to the Dean**; Internship Progress = **Hours**; Analytics = **Reports**. Status tabs are under **Filter**, row actions under the three dots, and the semester is chosen on the Dashboard.

There is **no demo coordinator**. Sign in as the administrator, turn **Test data** ON, and create a test
coordinator in **User Accounts** with an `@example.test` e-mail; the activation link arrives in the test
mailbox. Sign in as that coordinator with the sign-in page's **Test data** switch ON. Do not use the real
coordinators' accounts for testing. A test coordinator for **BSA** already exists (created 2026-12-26):
`uat.coordinator@example.test`; its password is with the administrator. A coordinator has exactly one program,
so create another test coordinator for BSCRIM or BSIT tests.

The demo Dean account (dean@example.com) carries the real Dean's name. Until the real Dean has her own e-mail,
treat it as a real-world account: test only with the switch ON.

The demo Dean (dean@example.com) is the Dean of **BSA, BSCRIM and BSIT**. Because these programs have a Dean,
four things wait for the Dean's approval before they count (tested in steps 8A, 9A and T-D1 … T-D2):

| What the coordinator does | What waits for the Dean | Where the Dean decides |
|---|---|---|
| Uploads an endorsement letter | The letter (students' Endorsement Letter stays incomplete) | **Approvals** |
| Records an agreement as Active | The agreement (saved as "pending signature") | **Approvals** |
| Submits the final placement list of a batch | Starting the deployment | **Final Placement Lists** |
| Asks the Dean (extension, other request) | The request | **Approvals** |

A program without a Dean account skips these approvals.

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
- Switch OFF = **Real data only**. Switch ON = **Test data only** for students, semesters and batches (and
  everything inside them: enrollments, placements, opportunities, placement lists, reports).
- Host establishments (HTE), their supervisors and agreements (MOA) are shared: real ones show in both.
- Turning the switch back shows the other environment again. Nothing is copied or moved between them.
- Every role has the switch. Test accounts (the sample students and staff) always see the test data.

---

## 3. Setup verification (before placement tests)

Current semester: **AY 2026–2027 · 1st Semester · Aug – Dec 18, 2026**. It exists once in Real data and once in
Test data (each with its own students). Semester names are plain, with nothing in brackets after them.
- Test data ON: AY 2026–2027 · 1st Semester (test students), AY 2025–2026 · 2nd Semester, AY 2025–2026 · 1st Semester.
- Test data OFF: AY 2026–2027 · 1st Semester (real BSCRIM Batch 3 and BSIT Batch 3), AY 2025–2026 · 2nd Semester and
  AY 2025–2026 · 1st Semester (real BSA, BSCRIM and BSIT batches; look only), and any real semester added later with
  + New semester.

> Not in the schedule: "BSA Test Semester 2026" and an empty AY 2026–2027 2nd Semester (both deleted 2026-12-14), Summer 2027
> (deleted), companies HTE-101 … HTE-120, SYN-CITY, SYN-SOFT, SYN-NET, SYN-EXPIRED, SP-000001 and HTE-672819 (archived). Do not look for them.

Check, and write down anything missing as **BLOCKED – configuration**:

| # | Check | Where | Current state (2026-12-13) |
|---|---|---|---|
| S1 | Required hours per program | Admin → Programs & Curriculum | BSA 400 h, BSIT 486 h, BSCRIM 540 h. BSCS, BSECE, BSED, BSEE, BSMA and BSPSYCH are inactive: do not test them. |
| S2 | Program linked to the current semester | Admin → Academic Terms / Coordinator → Monitoring Settings | All three linked. Requirements: BSA 5, BSIT 14, BSCRIM 10. Enrolled (switch ON, test): BSA 67, BSIT 30, BSCRIM 42. Enrolled (switch OFF, real): BSIT 30, BSCRIM 42, BSA 0. |
| S3 | Companies with an **active agreement** | Coordinator → Agreements (MOA) | 40 companies, each with an active agreement: BSA DAE-HTE-001 … 010 (real), BSCRIM HTE-CR-001 … 009 (real stations; agreement numbers UMTC-BSCRIM-MOA-…, the in-campus site IN-CAMPUS-HTE-CR-009), BSIT BSIT-HTE-001 … 011 (real), BSIT HTE-IT-001 … 010 (test). Test agreements whose number is also used by a real one start with "TEST-". |
| S4 | Each company has a **supervisor** | Company → **Supervisors** tab | BSA: 23 supervisors, 10 of them placeholders "Supervisor Not Recorded (Hte-0nn)", one per firm; do not rename them during tests. BSCRIM: 12. Real BSIT BSIT-HTE-001 … 010: one each; **BSIT-HTE-011 (Tagum Doctors Hospital): none**. **BSIT HTE-IT-001 … 010 (test): none** – add a test supervisor (`@example.test`) with **Add supervisor** before BSIT step 9 (approving a placement needs a supervisor). |
| S5 | Each company has **program capacity (slots) for the current semester** | Company → **Program capacity** | Set: BSA 10 companies (127 slots), BSIT 10 companies (30 slots), BSCRIM 9 stations (43 slots). |
| S6 | At least one **published** opportunity with tasks, required skills and slots | Coordinator → Opportunities | Switch ON (test): BSA 10, BSIT 10 (HTE-IT), BSCRIM 9. Switch OFF (real): BSIT 11, BSCRIM 9. BSCRIM has one opportunity per station for the rotation records; BSCRIM students are still placed by **station rotation**, not by applying. |

Notes before testing:
- **BSIT recommendations are empty until requirements are approved.** The BSIT test opportunities require
  cleared requirements, and the BSIT test students have not cleared theirs. Approve a test student's
  requirements first (step 6A), then generate (step 7).
- **BSCRIM** students get AI recommendations ordered by skills match, then distance. Their stations are still assigned by the rotation schedule.
- The trained ML model ranks BSA and BSIT. AI and ML tests are in section 10.

Do not start placement tests (section 4, steps 8–13) until S1–S6 are met for the program you test.

---

## 4. End-to-end workflow

Do the steps in order. Steps 4–6 may be done in any order, but skills (step 5) must exist before step 7.

| Step | Role | Action | Expected result |
|---|---|---|---|
| 1 | Coordinator | Student Profiles → **Import students**. Click **Excel template**, fill 2 fictional students (6-digit Student ID, First/Middle/Last name, e-mail, program BSA or "BS Accountancy", year level). Choose **AY 2026–2027 · 1st Semester** and upload. | Rows are checked automatically. **Review and import N students** opens **"Are you sure you want to import this list?"** with a table. Nothing is saved until **Yes, import**. A "Student Name" column next to Middle/Last Name is read as the first name. |
| 1A | Coordinator | Student Profiles → **Add student**: type one student by hand. | Student ID accepts digits only (6), names accept letters only and are capitalized ("rhea palomo" → "Rhea Palomo"), the current semester is chosen first. Saved student appears in the list. |
| 2 | Student | Open http://localhost:8025. | One activation e-mail per new student. |
| 3 | Student | Open the link, set a password, accept the privacy notice. Sign in with the Student ID, then with the e-mail, with the sign-in page's **Test data** switch ON (these are test students). | Account active; the Getting Started checklist shows. Both sign-ins work. |
| 4 | Student | Profile: contact number, home location, travel distance, up to 3 preferred places. Save. | Contact number takes **digits only, at most 11** (letters cannot be typed); a pasted `+63 917 123 4567` becomes `09171234567`; the note shows "Saved as 0917 123 4567". |
| 5 | Student | Competencies: add skills with levels. | Each skill shows under Your Skills with its level. |
| 6 | Student | Requirements: upload Resume, Application Letter, Institutional Requirements. | Status Pending. The Endorsement Letter has no upload button for students. |
| 6A | Coordinator | Requirements (opens on **To review**): **Review** next to the student, approve one document, return another with a reason. | Student sees Approved and Returned (with the reason) and can upload a replacement. |
| 7 | Student | Recommendations → generate; then Opportunities. | Opportunities in match order (Rank and similarity score), using the saved distance and preferred places. Opportunities without required skills say "No required skills listed". |
| 7A | Student (optional) | My Internship → **Propose a place**. | Student sees "Waiting for your coordinator". Coordinator: Pending Approvals → **Places proposed by students** → tab **New** → **Review** → Approve / Ask for more information / Decline. |
| 8 | Coordinator | Upload the **endorsement letter** (Requirements → Upload endorsement letter, or the company page). Choose the company and semester, then the PDF. | The letter is read: students named in it are **ticked and listed first**. If they are in another semester, the window switches to it; if the letter names another company, a warning offers **Switch to …**. Then **"Are you sure you want to endorse these N students?"** lists them. After **Yes**, the letter shows **Waiting for the Dean**; the students' Endorsement Letter stays incomplete until the Dean approves (step 8A). The Dean is notified. |
| 8A | Dean | **Approvals** → the endorsement letter → **Approve** (asks "The letter counts for its students: their Endorsement Letter becomes Completed."). With a second letter: **Return with a note**. | Approved: the letter shows **Received**; the students' Endorsement Letter becomes Completed. Returned: the coordinator sees **Returned by the Dean** with the note; after the coordinator corrects the letter it goes back to the Dean automatically. A letter request has no **Withdraw** button. |
| 9 | Coordinator | Pending Approvals → approve the placement and choose its **supervisor**. For several students: tick them → **Approve selected** → one supervisor per company and one start date. | A supervisor must be chosen (the company needs one, see S4). The placement shows on the student's My Internship. The next step shown is to send the Final Placement List to the Dean. A student who cannot be approved is listed with the reason; the others are saved. |
| 9A | Coordinator → Dean | Coordinator: **Final Placement List** → choose the batch → check **Students** and **Not ready** → **Send to Dean** (the system makes the list and its PDF; a signed copy is optional). Place one more student after approval → **Send changes to Dean**. Dean: **Final Placement Lists** → open it → **Approve**, or **Return for Revision** with remarks. | Returned: the coordinator sees "Dean's remarks" and can submit a new version (version history kept). Approved: the list is locked and deployment can start. |
| 10 | Coordinator | Internship Progress: each student is listed once with the **Next step**. Start one with **Open records** → Start deployment, or several with **Start ready students**. | Blocked, with the reason, while: a requirement is missing (including an Endorsement Letter the Dean has not approved); the Dean has not approved the final placement list ("The Dean has not approved the final placement list for this batch yet…"); the placement has no supervisor; or the start date has not come. Once all are met, it starts. Student can add time logs and weekly journals. |
| 11 | Supervisor | Assigned Interns → the student → Hours: certify one log, return another with a reason. | Certified hours add up; the returned log shows its reason. Coordinator's **Open records** shows the logs table (Certified / Waiting / Returned). |
| 12 | Supervisor | Evaluate → complete and submit. | Saved; visible to the coordinator and the student. |
| 12A | Coordinator | With attendance or an evaluation still waiting: Internship Progress → **Remind supervisors**. | Each supervisor with waiting work gets one notification saying how much and for whom. Not offered again for them that day. |
| 13 | Coordinator | After the required hours: **Open records** → read the checklist → certify hours, end deployment. Or **Complete ready students** for several. | The checklist shows hours, attendance, documents and both evaluations. While something is missing the student is not in the ready list, and End deployment cannot be pressed. After: placement Completed; the internship chat becomes read-only. |
| 13A | Coordinator | With a second student: end a deployment early with a reason; later place again or **Extend internship**. | Certified hours are kept; remaining hours show; the next placement adds to the earlier hours. |
| 14 | Dean | Executive Dashboard, Host Establishments, Analytics, **Approvals**, **Final Placement Lists**. | Numbers match the test records (switch ON); programs listed **BSA, BSCRIM, BSIT**. Approvals shows the decisions from steps 8A and T-D1 … T-D2; Final Placement Lists shows the list from step 9A. The Dean approves or returns but cannot upload or edit an endorsement letter. |
| 15 | Admin | Dashboard, User Accounts, Audit Trail. | The actions done in this test appear in the audit trail (test actions only with the switch ON). |

---

## 5. Feature tests added since the last guide

| # | Role | Action | Expected result |
|---|---|---|---|
| T-I1 | Coordinator | Import history (under **More**, next to every Import button): open **Details**, then **Undo import** on a test import. | Undo removes what that import added if not used yet; anything already used is kept and listed with the reason; the import shows "Undone". Only imports made from 2026-12-04 can be undone. |
| T-I2 | Coordinator | Import history → **Delete** an import. | Asks first; the history entry is gone; the students it added stay. |
| T-I3 | Coordinator | Host establishments → Import Excel → **Fill in the Excel template** → import a new company without an HTE ID. | Saved straight away when there are no errors; the company gets the next code (e.g. HTE-121); latitude/longitude may be empty. |
| T-C1 | Coordinator | Agreements (MOA) → **Add Memorandum of Agreement** → choose a PDF. | Reference, company, program and dates are read and filled in; **"This is the agreement info. Are you sure you want to add it?"** table; saved with its PDF. An agreement recorded as Active is saved as **pending signature** and sent to the Dean (T-D2). Word/images are refused (PDF only). Import Excel and Import history buttons are not on this page. |
| T-C2 | Coordinator | Open an agreement → **Edit agreement** → Replace with a corrected PDF. | New file shown; the old one under **Earlier versions** (who and when), downloadable. |
| T-C3 | Coordinator | Opportunities → **Reuse the opportunities of an earlier semester** → choose a semester → Copy opportunities. | Copies appear as drafts; a message says how many were copied or why none were. |
| T-C3b | Coordinator, then Student | Opportunities → Edit opportunity → **Schedule and status** → choose the working days, set the daily start and end times → Save. Then open the same opportunity as a student. | The card and the student's details show, for example, "Mon to Fri, 8:00 AM to 5:00 PM". An opportunity without a schedule says "Not set". Entering only one of the two times is refused. |
| T-C4 | Coordinator | Company → **Supervisors** tab: Add supervisor (name, e-mail), Edit, Re-send link, Remove. | Account created and linked; activation e-mail in the mailbox; Remove keeps the account and is refused while the supervisor has interns there. |
| T-C5 | Coordinator | Add host → check the code box. | Next code filled in (HTE-121 …), can be changed. |
| T-C6 | Coordinator | Student Profiles → a student's name. | Profile window: contact, account, skills; per semester: requirements with states, endorsement, internship with hours bar and evaluations. |
| T-C7 | Coordinator | Company → **Program capacity** → Add program capacity. | Table Program · Semester (full name) · Slots · Taken · Left; Edit per row. |
| T-C9 | Coordinator | Student Profiles → a test student you just added by mistake (never activated) → **More** → **Remove** → type a reason → **Remove student**. Then try **Remove** on a student who activated the account or has a placement. | First: the student disappears; the same Student ID and e-mail can be added again; the audit trail shows "student.removed_as_mistake". Second: refused with the reason ("already activated" / "already has records"); use **Withdraw** instead. A student with another semester keeps the other enrollment. |
| T-S1 | Coordinator | Student Profiles → **Add student** → under Term, **+ New semester**: academic year 2018-2019, 1st Semester, only month and year for the start (Aug 2018) and end (Dec 2018), no day → **Add semester**. Fill in the student → **Add student**. | Saved without dates (they are optional). The new semester is picked in the Term box straight away as "AY 2018–2019 · 1st Semester · Aug – Dec 2018" (months only, nothing in brackets) until exact dates are typed with Edit. The student is saved into it (its batch is made automatically). It shows in filters and History. There is no Semesters item in the sidebar. |
| T-S2 | Coordinator | Add the same semester again. Then try year 2019-2021, and an end date before the start date. Also open the Semester box for a year that already has a 1st Semester. | The existing one says "· already added" in the Semester box. Each is refused with a plain message ("already exists" / "the second year must be the next year" / "the end date must be after the start date"). |
| T-S3 | Coordinator | Add student → **Manage semesters** → **Edit** a semester → change the dates → **Save changes**. Then **Turn off** a semester and **Turn on** an ended one. | Dates saved; its students stay in it. Turn off moves it to History (students kept). Turning on an ended one asks to change the end date first. |
| T-S4 | Coordinator | Manage semesters → a batch → **Turn off**. Add student into that semester. Turn it back **on** and try again. | While off, that semester is not offered for that program and adding is refused. When on, the student is added. |
| T-S5 | Coordinator | **Add student** → Term dropdown. | Every semester of the current environment is offered, old or new (no year limit). Names are plain: no "(ended)", "(Real history)" or "(Test data)". A student of an old semester can be opened and **Edit enrollment** works in History. **Year level** accepts any number from 1 up (for example 6 or 7); there is no 5th-year limit. |
| T-C8 | Coordinator | Student Profiles → History → Move to next term / Not continuing; current term → **Sort: Not activated first**. | Moved student appears in the chosen term; not-activated students listed first. |
| T-D1 | Coordinator → Dean | **Dean Approvals → Ask the Dean** (try an extension and an "Other request" with a PDF). Dean: **Approvals** → Approve one, **Return with a note** the other. | Dean is notified; coordinator sees Approved / Returned with the note; a waiting request can be withdrawn. |
| T-D2 | Coordinator → Dean | After T-C1 (test agreement recorded as Active): Dean **Approvals** → the agreement → **Approve**. | The agreement becomes **Active** (unless it overlaps another active agreement of the same company; then it stays pending and the Dean is told why). |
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
| T-ISO4 | A test student account | Sign in with the sign-in page's **Test data** switch ON. | Sees their own test records (test accounts always work in test data). With the switch OFF the same e-mail/ID and password is refused. |
| T-ISO5 | Test coordinator (switch ON) | Student Profiles → **Add student** (or Import): a test student with a new 6-digit ID and the e-mail **student@example.com** (the demo student, which is a real-world account). | Accepted with no conflict and no warning. The demo student is unchanged: sign in as student@example.com (switch OFF, password `password`) and check name, e-mail and records. |
| T-ISO6 | Test student from T-ISO5 | Open the activation link in the mailbox and set a password. Sign-in page: **Test data ON**, student@example.com + the new password. Sign out. **Test data OFF**, student@example.com + `password`. | ON opens the test student (the app opens with Test data on). OFF opens the demo student. Each password works only in its own world. |
| T-ISO7 | Test student from T-ISO5 | Sign-in page → **Forgot password?** → Test data ON → student@example.com. Use the link from the mailbox. | The link contains `test=1`. After the reset, only the test account has the new password; the demo student still signs in with `password` (switch OFF). |
| T-ISO8 | Test coordinator (switch ON) | A test company (HTE-IT-…) → **Supervisors** → **Add supervisor** with the e-mail supervisor@example.com. | A new **test** supervisor account is created and linked to the test company. The demo supervisor is not linked to it and is unchanged. |
| T-ISO10 | Coordinator | Switch OFF: open Add student → Manage semesters, the semester dropdowns (dashboard, Student Profiles, Add student, Import, reports). Switch ON: the same. | OFF: only real semesters. ON: only test semesters. The same name (e.g. AY 2026–2027 · 1st Semester) may appear in both, but each holds only its own students; no record shows in both. |
| T-ISO11 | Coordinator | Switch ON: add, edit and turn off a test semester. Switch OFF. | The real semesters, their dates and students are unchanged; the test semester is not listed. |
| T-ISO12 | Coordinator | Switch ON: try to add a test student into a real semester (or OFF: a real student into a test semester), e.g. by an old link or import file. | Refused: "This semester belongs to Real data / Test data. Turn the Test data switch off / on." |
| T-ISO13 | Coordinator | Host Establishments and Agreements (MOA) with the switch OFF and then ON. | The same real companies and agreements are listed both times, unchanged. Test companies show only with the switch ON. |
| T-ISO14 | (automated) | `php artisan test --filter=SemesterSeparationTest` | All pass: semesters, batches and students follow the switch strictly; HTE stay shared; old semesters can be added and edited; duplicates and bad dates are refused; a turned-off batch takes no students. |
| T-ISO9 | (automated) | `php artisan test --filter=TestRealSeparationTest` | All tests pass: same Student ID and e-mail once in test and once in real; real import never reads/changes test records and the reverse; import into a test semester stays test; sign-in, password reset, new accounts, supervisors and mobile numbers each stay in their own world. |

Test data and real data are **separate worlds**. A Student ID, e-mail address or mobile number may exist once in
the test records and once in the real records. An import, a hand-added student, a new account or a new
supervisor only looks at its own world (test when the Test data switch is on or when saved by a test account), so
it never matches, renames or changes a record of the other world. Semesters and batches are separate too: each
semester belongs to one world, test students only go into test semesters and real students only into real ones.
On 2026-12-15 the 139 test students of AY 2026–2027 · 1st Semester were moved (nothing deleted) into their own test
copy of that semester; the real semester kept its real student and setup unchanged.

---

## 7. Role-based page check

Open each page with the matching account: it loads, shows correct data, and its buttons work.

- **Student:** Dashboard · Skills · Companies (Suggestions, Openings, Map) · My internship · Requirements · Inbox (chat) · Notifications · Profile
- **Practicum Coordinator:** Dashboard · Recommendations · Pending Approvals · **Dean Approvals** · **Final Placement List** · Student Profiles (Current term / History) · Host Establishments · Agreements (MOA) · Opportunities · Internship Progress · Monitoring Settings · Requirements · Evaluations · Analytics · Accessibility Map · **Import history** · Inbox · Notifications · Profile
- **HTE Supervisor:** Dashboard · Interns · Hours · Evaluations · Company (Profile, Openings, Agreements) · Inbox · Notifications · Profile
- **Dean:** Dashboard · **Approvals** (To approve, **Final lists**) · Programs (Performance, Distance) · Companies · Reports (Overview, Accreditation, Export data, Audit trail) · **Inbox** · Notifications · Profile
- **Administrator:** Dashboard · Students · User Accounts · Roles & Permissions · Student Import · Host Establishments · Opportunities · Agreements (MOA) · Final Placement Lists (view only) · Programs & Curriculum · Monitoring Settings · Academic Terms · Chat Availability · Notifications · Audit Trail · Backup & Recovery · System Settings (incl. Recommendation learning) · Management panel (/manage)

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

---

## 10. AI, ML and all functions

### AI and ML tests

| # | Role | Action | Expected result |
|---|---|---|---|
| T-AI1 | Student | Competencies: add a skill. Wait a minute, then open **Recommendations**. | The list updates by itself. Each company shows its rank, similarity score and matching skills. |
| T-AI2 | Student | Add a skill in other words (for example "Marunong mag-ayos ng kompyuter"). | Companies with computer work score higher, although no word is the same. |
| T-AI3 | Student | Save a home location, then open Recommendations. | The distance in km shows for companies that have a map point. |
| T-ML1 | Coordinator (BSA or BSIT) | Insights → **AI Matching Model**, switch OFF, then ON. | OFF: the real model, "Compared with the final placement list". ON: the test model. Each shows its own precision, recall and F1. |
| T-ML2 | Coordinator | Recommendations → judge one student as suitable or not suitable (switch ON). | Saved for one student at a time. The system's suggestion shows only after the answer is saved. |
| T-ML3 | Coordinator | System Settings → **Recommendation learning** → Update recommendations. | The run is recorded. A new model is used only if it beats similarity alone; otherwise the current one stays. |
| T-ML4 | Coordinator (BSCRIM) | Open Recommendations. | Ordered by skills match, then distance. The trained model covers BSA and BSIT only; stations are still assigned by rotation. |

### Completion of every function (checked 2026-12-28)

Completion means the function is built, its automated tests pass and its pages open without errors. It does not measure how accurate the AI is, and it is not a Beta test result.

| Group | Function | What it does | Tests passed | Pages opened | Completion |
|---|---|---|---|---|---|
| AI | Text embeddings (E5) | Turns a student's skills and a company's tasks into 768 numbers that hold their meaning. Model: intfloat/multilingual-e5-base. | 12 of 12 | – | **100%** |
| AI | Skills match by meaning | Compares student and company by cosine similarity, so different words with the same meaning still match. Works with English and Filipino. | 5 of 5 | 1 of 1 | **100%** |
| AI | Reading scanned letters and agreements (OCR) | Reads names, company and dates from PDF, Word and picture files. | 2 of 2 | 1 of 1 | **100%** |
| ML | Logistic Regression ranking | Orders companies using skills match, distance, skill overlap and program. BSA and BSIT. | 23 of 23 | 1 of 1 | **100%** |
| ML | Model training, checking and install | Trains again when there are new judgments. Installs a model only if it beats similarity alone. | 37 of 37 | 1 of 1 | **100%** |
| ML | AI Matching Model page | Shows the model in use, its scores and what it learned from. Real and test data are separate. | 21 of 21 | 1 of 1 | **100%** |
| ML | Coordinator judgments | The coordinator marks one student at a time as suitable or not suitable. The model learns from the answers. | 7 of 7 | 1 of 1 | **100%** |
| ML | Past internship results | Results of earlier interns at a company count for part of the order. | 6 of 6 | 1 of 1 | **100%** |
| Matching | Eligibility rules | Keeps only companies with an active agreement, a free slot, the right program and complete requirements. | 13 of 13 | 1 of 1 | **100%** |
| Matching | Distance in kilometers | Straight-line distance from the student's home to the company. | 6 of 6 | 2 of 2 | **100%** |
| Matching | Reasons for each match | Shows the matching skills, score, rank and distance. | 11 of 11 | 1 of 1 | **100%** |
| Matching | Automatic recommendations | Updates every 10 minutes when skills or companies change. | 5 of 5 | – | **100%** |
| Matching | Automatic openings | Creates and updates openings from the company's data. | 11 of 11 | 1 of 1 | **100%** |
| Matching | Group placement (allocation) | Assigns students to companies within the available slots. | 13 of 13 | 1 of 1 | **100%** |
| Matching | Station rotation and platoons | Weekly rotation of BSCRIM platoons across stations. | 9 of 9 | 1 of 1 | **100%** |
| Placement | Student requirements | Upload, approve, return and track documents. | 17 of 17 | 2 of 2 | **100%** |
| Placement | Endorsement letters | Letters per company, approved by the Dean. | 15 of 15 | 2 of 2 | **100%** |
| Placement | Company agreements (MOA) | Files, dates, status and expiry reminders. | 11 of 11 | 2 of 2 | **100%** |
| Placement | Companies, slots and supervisors | Company records, capacity per program and supervisor accounts. | 11 of 11 | 2 of 2 | **100%** |
| Placement | Places proposed by students | Student proposes a company; the coordinator reviews it. | 5 of 5 | 2 of 2 | **100%** |
| Placement | Dean approvals and final placement list | Submit, return, revise and approve. | 16 of 16 | 4 of 4 | **100%** |
| Monitoring | Hours, time logs and weekly reports | Student records, supervisor certifies. | 10 of 10 | 2 of 2 | **100%** |
| Monitoring | In-campus training, formation and events | Attendance for campus duty and Monday formation. | 8 of 8 | 1 of 1 | **100%** |
| Monitoring | Monitoring flags and reminders | Finds late hours, reports and evaluations, and sends reminders. | 19 of 19 | 2 of 2 | **100%** |
| Monitoring | Evaluations | Rubrics per program, scoring and printed form. | 6 of 6 | 2 of 2 | **100%** |
| Monitoring | Completing or extending an internship | Checks hours and documents before closing. | 10 of 10 | 1 of 1 | **100%** |
| Communication | Chat | Direct and group messages, files, replies and seen status. | 8 of 8 | 4 of 4 | **100%** |
| Communication | Notifications and e-mail | Notices on the site and by e-mail. | 2 of 2 | 5 of 5 | **100%** |
| Reports | Dashboards and analytics | Live figures per role and program. | 7 of 7 | 4 of 4 | **100%** |
| Reports | Reports and export | Excel, CSV and PDF files. | 3 of 3 | 2 of 2 | **100%** |
| Reports | Audit trail | Records who did what and when. | 1 of 1 | 2 of 2 | **100%** |
| Administration | Sign-in, activation and passwords | Login by e-mail or Student ID, activation links and reset. | 54 of 54 | – | **100%** |
| Administration | Roles, access and privacy notice | Each role sees only its own pages and records. | 38 of 38 | 2 of 2 | **100%** |
| Administration | Profiles | Contact, address, home location, photo and skills. | 24 of 24 | 5 of 5 | **100%** |
| Administration | Student records and Excel import | Add, import, undo, withdraw and archive. | 48 of 48 | 3 of 3 | **100%** |
| Administration | Programs, semesters and batches | Term dates, batches, history and carry-over. | 26 of 26 | 2 of 2 | **100%** |
| Administration | Separate real and test data | Test records never mix with real ones. | 22 of 22 | – | **100%** |
| Administration | Backup and restore | Scheduled backup, and restore into a separate database. | 7 of 7 | 2 of 2 | **100%** |
| Administration | Management panel (/manage) | Record management for administrators. | 17 of 17 | – | **100%** |

**All 39 functions: 100%.** Full run: 603 backend tests, 602 passed, 1 skipped (it needs a workbook that is not on this computer), 0 failed. The 21 AI service tests passed, and 79 pages were opened as all five roles. Some tests cover more than one function.

### How accurate the real ML model is

Compared with the final placement lists (127 students). A company that was not chosen can still be suitable.

| Program | Precision | Recall | F1 |
|---|---|---|---|
| BSIT (90 students) | 0.37 | 0.84 | 0.51 |
| BSA (37 students) | 0.10 | 0.68 | 0.17 |
| Both programs | 0.22 | 0.80 | 0.35 |
| Similarity alone, both programs | 0.15 | 0.58 | 0.23 |

### Not finished: needs people, not code

Because of these, compliance with the manual is 95.7%, not 100%.

| What | Who |
|---|---|
| Usability survey and Beta test | Students, coordinators and supervisors |
| Check and sign the Alpha test results | Researchers |
| Written adviser approval (FR-02, FR-07 wording and labels) | Adviser |
| 30 suitable and 30 not suitable judgments (5 and 4 so far) | BSA and BSIT coordinators |
| Decisions on the requests waiting in Dean Approvals | Dean |
| Real server and domain for HTTPS | School or group |
| 90 BSIT and 2 BSCRIM medical certificates, 10 signed BSA agreements and 1 BSIT agreement | Students, clinics and companies |
