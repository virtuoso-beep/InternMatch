# InternMatch test blueprint

Test the whole system from the very start, one step at a time. Do the step, check "You should see", tick the box.

## Before you start (one time)

| What | Where |
|---|---|
| The app (student, coordinator, supervisor, dean) | http://localhost:8080 |
| Admin area | http://localhost:8000/manage |
| Test mailbox (all e-mails land here, never in real inboxes) | http://localhost:8025 |

- Start the system first: `docker compose up -d`, then wait 1 minute.
- Use **made-up students only**, for example `test.student1@example.test`.
- Turn the **Test data switch** on (small switch in the top bar). Keep it on while testing.
- Student Profiles → **Import history** opens its own page; each import can be deleted (the students stay).
- Two people at once: one normal window + one private window.
- Page looks old: press **Ctrl+F5**.

## Setup check (coordinator or admin)

For BSA this is already done: **BSA test semester 2026** is open, and 9 test companies (HTE-105, 108, 109, 110, 113, 115, 117, 118, 120) each have slots, an agreement, a supervisor and an opportunity.

For another program, check:
1. [ ] **Term**: an open term is linked to the program.
2. [ ] **Hours**: the program has its required hours (BSA 400, BSIT 486, BSCS 350).
3. [ ] **Company**: it has an active Memorandum of Agreement for the program, slots for this term, and a supervisor.
4. [ ] **Opportunity**: one published opportunity there, with tasks, skills and at least 1 slot.

No setup = no internships in step 7.

## The journey

| # | Who | Do this | You should see |
|---|---|---|---|
| 1 | Coordinator | **Student Profiles → Import Students.** Download the template. Add 1 or 2 fake students (6-digit ID, name, e-mail, program, year level). Choose **BSA test semester 2026** and the file. | "N ready to import". Click Import, then confirm. |
| 2 | Student | Open the **test mailbox**. | One activation e-mail per student. |
| 3 | Student | Click the link. Make a password (12+ characters, big and small letters, a number, a symbol). Accept the privacy notice. | The Dashboard opens with a **Getting started** box (5 steps). Signing in again works with Student ID or e-mail. |
| 4 | Student | **Profile.** Type a phone number, add home location, travel distance, up to 3 places. Save. | A letter shows an error. `917…` says the first 0 is missing. `0917 123 4567` or `+63 917 123 4567` says "Saved as 0917 123 4567". Changing a saved number asks "Replace?". |
| 5 | Student | **Competencies.** Add skills, pick a level for each. | Each skill shows under "Your skills" with its level. |
| 6 | Student | **Requirements.** Upload Resume, Application Letter, Institutional Requirements. | Each shows "Pending". Endorsement Letter has no Upload button. |
| 6a | Coordinator | **Requirements.** Approve one document, return one with a reason. | Student sees "Approved" and "Returned" with the reason, and uploads again. |
| 7 | Student | **Recommendations**: generate. Then open **Opportunities**. | Internships, best match first. Distance and place filters start from the profile. |
| 7a | Student (optional) | **My Internship → Propose a place**: a company not in the list. | "Waiting for your coordinator". Coordinator sees it in Pending Approvals. |
| 8 | Coordinator | **Upload endorsement letter** (Requirements page or the company page): company, term, file, received by, received date. Tick the student. | Student's Endorsement Letter turns **Completed**. An unticked student stays "Not yet submitted". |
| 9 | Coordinator | **Pending Approvals**: approve the student's placement. | Student sees it under My Internship. |
| 10 | Coordinator | **Internship Progress → Start deployment.** | If a document is not approved, it says which. When ready, the student can send time logs and weekly journals. |
| 11 | Supervisor | **Assigned Interns** → the intern's card → **Hours**: certify one log, return one with a reason. | Student's certified hours go up. Dashboard shows the supervisor's companies. |
| 12 | Supervisor | Same card → **Evaluations → Add evaluation** (form F-13050-010). Click 5 to 1 for each item, write the tasks and hours under Section I, choose Submit. | Coordinator and student can see it. Rating shows "x.xx of 5". |
| 12a | Student | **My Internship → Evaluations → Evaluate the company** (form F-13050-026). Rate all 22 items, Submit. | Coordinator can see it. The supervisor can **not** see it. |
| 13 | Coordinator | Hours all done: **Certify hours**, then **End deployment**. | Try it before step 12 or 12a: it says which document or evaluation is missing. After both: "Completed". Supervisor chat turns read-only. |
| 13a | Coordinator | Hours not done (second student): **End as incomplete**, type why. | Hours are kept. Pending Approvals shows "Needs X more hours". Place again; it completes when old + new hours reach the program's hours. |
| 14 | Dean | **Executive Dashboard, Host Establishments, Analytics.** | Numbers include this student. The letter is listed, read only. |
| 15 | Admin | **Dashboard, User Accounts, Audit Trail.** | This test's actions are in the audit trail. |

Steps 4 to 6 can be in any order. Step 5 must come before step 7.

## Check the 2025 BSA batch (History)

Coordinator (jm.flores), **Test data switch on**.

1. [ ] **Dashboard → Batch: AY 2025–2026 · 1st Semester.** Numbers change to the 2025 batch. Switch test data off: that batch disappears from the list.
2. [ ] **Student Profiles → History → AY 2025–2026 · 1st Semester (Aug 19 – Dec 18, 2025).** 101 students (the 100 from the Excel plus Anne Dela Cruz): Completed 61, Incomplete 5, Not placed 35.
3. [ ] Open a Completed student's **Requirements**: every document Approved, each file is a "SYNTHETIC TEST DATA" PDF; the Endorsement Letter opens a preview of the company's letter.
4. [ ] **Internship Progress → History**: 400 certified hours for Completed students; no time log on Aug 21, Aug 25, Oct 31 or Dec 8, 2025. Open a Completed student's evaluation: it is form F-13050-010.
5. [ ] **Memorandum of Agreement**: **View** UMTC-BSA-MOA-2024-001 (Aurelio-Yap and Solas): the PDF shows inside the window, status Active. The 10 UMTC-BSA-MOA agreements are test data. "Expiring soon" means 60 days or fewer.

## Check every page

Open each page. Tick it if it loads, nothing jumps, and the buttons work.

| Role | Pages |
|---|---|
| Student | [ ] Dashboard [ ] Competencies [ ] Opportunities [ ] Recommendations [ ] My Internship [ ] Requirements [ ] Accessibility Map [ ] Profile |
| Coordinator | [ ] Dashboard [ ] Recommendations [ ] Pending Approvals [ ] Student Profiles (Current term and History) [ ] Host Establishments [ ] Memorandum of Agreement [ ] Opportunities [ ] Internship Progress [ ] Monitoring Settings [ ] Requirements [ ] Evaluations [ ] Analytics [ ] Accessibility Map |
| Supervisor | [ ] Dashboard [ ] Assigned Interns [ ] Attendance & Hours [ ] Evaluations [ ] Company Profile [ ] Internship Opportunities [ ] Memorandum of Agreement |
| Dean | [ ] Executive Dashboard [ ] Program Performance [ ] Host Establishments [ ] Placement Equity [ ] Analytics [ ] Accreditation Reports [ ] Export Data [ ] Audit Trail |
| Admin | [ ] Dashboard [ ] Students [ ] User Accounts [ ] Roles & Permissions [ ] Student Import [ ] Host Establishments [ ] Opportunities [ ] Memorandum of Agreement [ ] Programs & Curriculum [ ] Monitoring Settings [ ] Academic Terms [ ] Chat Availability [ ] Notifications [ ] Audit Trail [ ] Backup & Recovery [ ] System Settings |

On every page also check:
- [ ] Test data switch: on shows test records, off hides them. On dashboards it sits next to **Batch** in the page header.
- [ ] Pages with **Current term / History** show the semester, e.g. "AY 2026–2027 · 1st Semester · Aug 10 – Dec 19, 2026".
- [ ] Dropdowns open the app's own list.
- [ ] Windows close with the X.
- [ ] Lists fade a little while loading.

## Tips

- Something wrong? Write the step number, the page, and what you saw.
- Formal Pass/Fail record: `docs/UAT_CHECKLIST.md`.
