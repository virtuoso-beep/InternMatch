# Recommendation learning (supervised reranking)

Spec §9 and Development Guide Phase 9. Logistic Regression is used only when the documented rule is met;
otherwise recommendations use similarity, then distance.

## How a model is trained and installed

Run it from InternMatch, not by hand:

- Administrator: **System Settings → Recommendation learning → Update recommendations**
- Command line: `php artisan ml:retrain`

Laravel collects the approved coordinator judgments (suitable / not suitable; uncertain is excluded), checks
that there are at least **30 suitable and 30 not-suitable** labels, and sends them to the AI service
(`POST /ml/train`). The AI service (`ml/learning.py`):

1. uses four features: similarity score, straight-line distance, skill overlap (the share of the
   opportunity's required skills that the student lists, compared by name) and program (one shared model);
2. evaluates with **leave-one-student-out** cross-validation and reports accuracy, precision, recall and F1,
   overall and per program;
3. installs the model only if its leave-one-student-out F1 is **better** than a model using similarity
   alone, and every program in the data has both suitable and not-suitable labels;
4. evaluates the fallback ranking with Precision@3, Recall@3 and NDCG@3 against keyword-overlap and
   distance-only baselines.

The model is written to `ML_MODEL_DIR` (the `ai_models` volume, `/models/ranker`), swapped in atomically and
reloaded without restarting the service or rebuilding the image. If the rule is not met or the model does not
pass, the current model stays. Every run is recorded in Laravel (`ranker_runs`).

## Test data

Synthetic labels are test data. They are marked on the model card, never count toward the 30/30 rule for
real judgments, and a model built from them is used only when `ML_ALLOW_SYNTHETIC_MODEL=1`, which is set in
both `docker-compose.override.yml` (local) and `docker-compose.production.yml`. Even then it ranks **test students
only** (`allow_test_model`); real students keep similarity order, then distance. While such a model ranks,
screens say "Test mode: rankings use practice data, not real coordinator judgments."
`php artisan ml:retrain --test-data` (or "Use practice data" on the admin card) uses every labelled synthetic
record that can be scored, with the same 30/30 rule and the same install check.

Test rows are scored the way live ranking scores, so the model learns on the scale it ranks with: similarity
is the cosine of the stored E5 embeddings of the student and the opportunity, distance is the straight-line
distance from the student's profile to the host, and keyword overlap is the share of the opportunity's
competencies the student lists. The source file's own `skill_match_score` and `distance_km` are a different
measure (0 to 1 skill overlap, not E5 cosine) and are not used. Labels whose opportunity was not imported, or
that have no current embedding, are skipped and the command reports how many. Also skipped: pairs refused only
because of an expired agreement, no free slot or another program (these are filtered before ranking and say
nothing about fit), and older labels of a pair that was judged again.

### Real model from the final placement list (2026-12-28)

`MATCHING_LABEL_SOURCE=auto` (the default) uses coordinator judgments once there are 30 suitable and 30 not suitable, and the final list until then. `final_list` trains the real model on real BSA and BSIT placements: the company on
the final placement list is 1, every other company on the student's list is 0. Set `judgments` to use the coordinators'
answers instead; the two are never mixed. 0 means "not placed there", not "unsuitable", and the lists were made after
the placements, so this measures agreement with past placements, not success at placing students.

Leave-one-student-out, 127 students, 1,270 pairs: precision 0.22, recall 0.80, F1 0.35 (similarity alone: F1 0.23).
BSIT F1 0.51 (similarity alone 0.32). BSA F1 0.17 (similarity alone 0.18): the BSA openings list the same skills, so
the model cannot tell the companies apart. The real model is in `/models/ranker`, the test model in `/models/ranker-test`.

### Practice judgments of 2026-12-27

- **Source:** 575 pairs of practice students and practice companies (BSA 385, BSIT 190), drawn at random with a
  fixed seed. Claude (AI) judged them while acting as Practicum Coordinator. They are **not** judgments of the
  real coordinators and must not be reported as such.
- **Labelling:** two labels. Suitable: the student already has the main skill for the daily tasks and lives
  within daily travel. Not suitable: only general skills match, or the trip is about 40 km or more. Similarity,
  model score and the earlier label were hidden.
- **Consistency:** 66 pairs already had a label. Same answer in 32 of 40 (BSA) and 21 of 26 (BSIT). The newer label is used.
- **In the live database:** 287 of the 575 (`coordinator_labels.source_id` starts with `PRACTICE-20261227-`); the
  others are about companies or students that existed only in the test copy.
- **Training set:** 568 unique pairs (317 suitable, 251 not suitable, 159 students).

| Check | Previous model | New model |
|---|---|---|
| Leave-one-student-out F1, each on its own training labels (not directly comparable) | 0.588 | 0.898 |
| F1 on 288 pairs left out of training | 0.352 | 0.698 |
| Accuracy on those pairs | 0.490 | 0.736 |
| NDCG@3 on those pairs | 0.806 | 0.923 |

Limit: these labels were made by reading the skill lists, so skill overlap has a built-in advantage here. Only
judgments by the real coordinators can show how well the model works for real students. The previous model is
kept in `/models/retired/ranker-practice-20261211`.

## Research export

`php artisan ml:export-judgments` writes the labelled pairs to `backend/storage/app/private/ml/` as CSV for
analysis outside the system.
