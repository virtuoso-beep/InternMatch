# Coordinator recommendation judgments

The native management panel lists recommendation history only for an active coordinator's assigned programs. Administrators cannot make academic judgments.

A review records the recommendation ID, coordinator ID, judgment (`suitable`, `unsuitable`, or `uncertain`), supporting reason, explicit confirmation, approver and timestamps. A reason must contain 10–5,000 characters. The reviewer can inspect the frozen explanation and all earlier judgments before confirming a new judgment.

Every confirmation creates a new history entry and an audit record. It never edits the recommendation snapshot, overwrites an earlier judgment, or creates a placement. The allocation service uses the latest confirmed judgment for that student and opportunity, even after the list is generated again; unsuitable and uncertain judgments exclude it from proposals. Final placement remains a separate coordinator decision with current eligibility checks.

Synthetic QA judgments are retained as development evidence. They are not department-approved training data and do not establish a validated machine-learning model. Training, evaluation and production acceptance remain blocked until their required evidence is supplied.

Verification on October 1, 2026: two native/service tests passed with 25 assertions. A browser check confirmed the frozen explanation, saved a synthetic coordinator judgment, reloaded the screen, and verified that the judgment remained in history and the original recommendation facts were unchanged.

## Qualifications text in matching (2026-12-27)

The language model compares a student's skills with an opportunity's title, description, tasks, listed competencies and the **skill statements in its qualifications** (`App\Support\QualificationSkills`). Year level, sex, "eligible for internship" and documents to bring are left out of the similarity score: they say nothing about skills, and the checkable ones (year level, sex, cleared requirements) are applied as rules. A statement that is not recognized as one of these is kept.

Measured on the 522 scorable test labels (BSA, BSIT): NDCG@3 72.2% without qualifications, 72.3% with the full text, 72.2% with skills only; accuracy of the trained model 64.4%, 64.6% and 64.4%. None of the labelled opportunities states a skill in its qualifications, so these labels cannot show whether the change improves recommendations.
