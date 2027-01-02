"""Supervised reranking with a similarity fallback, and the training endpoint (spec §9).

- POST /recommendations/ml ranks eligible candidates. With an installed model that passed the documented rule
  it orders by the model's suitability probability; otherwise by similarity. `ranking_method` says which.
- POST /ml/train checks the rule, evaluates with leave-one-student-out, and installs the model only if it
  passes (ml/learning.py). The current model stays otherwise.
- A model from test labels is kept in its own folder (MODEL_DIR + "-test"), so real and test models are installed side
  by side: training one never replaces the other, and a test model never ranks a real student.
- Programs placed by station rotation (BSCRIM) have their own model from real judgments, in MODEL_DIR + "-rotation". It
  ranks only the programs it was trained on; the main model and this one never share labels.
- GET /recommendations/ml/status reports the active method and the installed model's card.

Eligibility (active opportunity, valid agreement for the program, remaining capacity) is decided by Laravel
before ranking; this service never receives ineligible opportunities.
"""
import json
import logging
import os
import shutil
import threading

import joblib
import numpy as np
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from similarity import cosine

try:
    from ml import learning
    from ml.model_card import CARD_NAME, MODEL_FILE, SCALER_FILE, check
except ImportError:  # pragma: no cover - imported from inside ml/
    import learning
    from model_card import CARD_NAME, MODEL_FILE, SCALER_FILE, check

logger = logging.getLogger(__name__)

router = APIRouter()

MODEL_DIR = os.getenv("ML_MODEL_DIR", os.path.join(os.path.dirname(__file__), "models"))
# Embedding model identity, echoed so Laravel can apply the same version check as /recommendations.
EMBEDDING_MODEL = "intfloat/multilingual-e5-base"
EMBEDDING_REVISION = os.getenv("MODEL_REVISION", "d128750597153bb5987e10b1c3493a34e5a4502a")

model = None
scaler = None
card: dict | None = None
inactive_reason: str | None = "Not loaded yet."
# The model from test labels, kept apart from the real one above.
test: dict = {"model": None, "scaler": None, "card": None, "reason": "Not loaded yet."}
# The model of the station rotation programs, also apart from the others.
rotation: dict = {"model": None, "scaler": None, "card": None, "reason": "Not loaded yet."}
_training = threading.Lock()


def allow_synthetic() -> bool:
    return os.getenv("ML_ALLOW_SYNTHETIC_MODEL") == "1"


def test_dir(folder: str | None = None) -> str:
    return (folder or MODEL_DIR).rstrip("/\\") + "-test"


def rotation_dir(folder: str | None = None) -> str:
    return (folder or MODEL_DIR).rstrip("/\\") + "-rotation"


def _separate_test_model(folder: str) -> None:
    """Earlier versions kept one model in one folder: a test model found there moves to its own folder."""
    try:
        with open(os.path.join(folder, CARD_NAME)) as handle:
            is_test = bool(json.load(handle).get("synthetic"))
    except (OSError, ValueError):
        return
    if is_test and not os.path.exists(test_dir(folder)):
        shutil.move(folder, test_dir(folder))


def _load(folder: str, allowed: bool) -> dict:
    """The model of one folder. Only a model with a valid passing card is activated."""
    found, reason = check(folder, allow_synthetic=allowed)
    if reason:
        logger.info("Supervised ranker in %s inactive: %s", folder, reason)
        return {"model": None, "scaler": None, "card": found, "reason": reason}
    try:
        loaded = {"model": joblib.load(os.path.join(folder, MODEL_FILE)), "scaler": joblib.load(os.path.join(folder, SCALER_FILE)),
                  "card": found, "reason": None}
        logger.info("Supervised ranker in %s active (trained %s).", folder, found.get("trained_at"))
        return loaded
    except Exception as error:  # a corrupt file must not take the service down
        reason = f"The model files could not be loaded: {error}"
        logger.error(reason)
        return {"model": None, "scaler": None, "card": found, "reason": reason}


def load_ml_assets(folder: str | None = None, allow_test_model: bool | None = None) -> None:
    """(Re)load the real ranker, the test ranker and the rotation ranker."""
    global model, scaler, card, inactive_reason, test, rotation
    folder = folder or MODEL_DIR
    allowed = allow_synthetic() if allow_test_model is None else allow_test_model
    _separate_test_model(folder)
    real = _load(folder, False)
    model, scaler, card, inactive_reason = real["model"], real["scaler"], real["card"], real["reason"]
    test = _load(test_dir(folder), allowed)
    rotation = _load(rotation_dir(folder), False)


load_ml_assets()


class MLCandidate(BaseModel):
    id: int = Field(gt=0)
    vector: list[float] = Field(min_length=768, max_length=768)
    distance_km: float | None = None
    keyword_overlap: float | None = Field(default=None, ge=0, le=1)


class MLRankingInput(BaseModel):
    student_vector: list[float] = Field(min_length=768, max_length=768)
    program: str | None = Field(default=None, max_length=50)
    # True only for test students: a model built from test labels never ranks a real student.
    allow_test_model: bool = False
    candidates: list[MLCandidate] = Field(max_length=1000)


class TrainingRow(BaseModel):
    student: str = Field(min_length=1, max_length=100)
    program: str = Field(min_length=1, max_length=50)
    similarity: float = Field(ge=-1, le=1)
    distance_km: float | None = Field(default=None, ge=0)
    keyword_overlap: float | None = Field(default=None, ge=0, le=1)
    label: int = Field(ge=0, le=1)
    synthetic: bool = False


class TrainingInput(BaseModel):
    rows: list[TrainingRow] = Field(max_length=5000)
    min_per_class: int = Field(default=learning.MIN_PER_CLASS, ge=1)
    # Where the labels come from: "judgments" (coordinators) or "final_list" (real placements).
    label_source: str = Field(default="judgments", pattern="^(judgments|final_list)$")
    # "rotation": the separate model of the programs placed by station rotation (real labels only).
    group: str = Field(default="main", pattern="^(main|rotation)$")


def _identity() -> dict:
    return {"model_name": EMBEDDING_MODEL, "model_version": EMBEDDING_REVISION}


def _slot(which: str) -> dict:
    if which in ("test", "rotation"):
        return test if which == "test" else rotation
    return {"model": model, "scaler": scaler, "card": card, "reason": inactive_reason}


def _card_summary(slot: dict) -> dict | None:
    if slot["card"] is None:
        return None
    keys = ("trained_at", "n_train", "counts", "programs", "synthetic", "label_source", "metrics", "fallback", "passed")
    return {k: slot["card"].get(k) for k in keys}


def _curve(slot: dict) -> dict | None:
    """How the probability changes with the similarity score for an average match (every other input at its training
    mean): probability = 1 / (1 + exp(-(intercept + slope * similarity))). The features are standardized, so an
    input at its mean adds nothing."""
    if slot["model"] is None or slot["scaler"] is None:
        return None
    slope = float(slot["model"].coef_[0][0]) / float(slot["scaler"].scale_[0])
    return {"intercept": float(slot["model"].intercept_[0]) - slope * float(slot["scaler"].mean_[0]), "slope": slope}


def _inputs(slot: dict) -> list[dict]:
    """What the model looks at: how much each input counts, its training mean and the value used when it is missing.
    With these, the curve can be drawn for the average match of one program without training again."""
    if slot["model"] is None or slot["scaler"] is None:
        return []
    card = slot["card"] or {}
    fills = {"distance_km": card.get("distance_fill"), "keyword_overlap": card.get("overlap_fill")}
    weights = slot["model"].coef_[0] / slot["scaler"].scale_
    return [{"feature": name, "weight": float(weight), "mean": float(mean), "fill": fills.get(name)}
            for name, weight, mean in zip(card.get("features", []), weights, slot["scaler"].mean_)]


def _status(slot: dict) -> dict:
    active = slot["model"] is not None and slot["scaler"] is not None
    return {"active": active, "ranking_method": "logistic_regression" if active else "cosine_fallback",
            "reason": None if active else slot["reason"], "card": _card_summary(slot), "curve": _curve(slot), "inputs": _inputs(slot)}


@router.get("/recommendations/ml/status")
def ml_status():
    """The real model, or the test model when there is no real one. "test" is always the test model and
    "rotation" the model of the station rotation programs."""
    real, practice = _status(_slot("real")), _status(_slot("test"))
    shown = practice if real["card"] is None and practice["card"] is not None else real
    return {**shown, "test": practice, "rotation": _status(_slot("rotation")), **_identity()}


@router.post("/ml/train")
def ml_train(data: TrainingInput):
    rows = [r.model_dump() for r in data.rows]
    practice = any(r["synthetic"] for r in rows)
    if practice and not all(r["synthetic"] for r in rows):
        raise HTTPException(422, "Test and real labels cannot be mixed.")
    if practice and data.group == "rotation":
        raise HTTPException(422, "The rotation model learns from real judgments only.")
    if practice and not allow_synthetic():
        raise HTTPException(422, "Test data can be used for training only when ML_ALLOW_SYNTHETIC_MODEL=1.")
    if not _training.acquire(blocking=False):
        raise HTTPException(409, "An update is already running.")
    try:
        folder = test_dir() if practice else rotation_dir() if data.group == "rotation" else MODEL_DIR
        report = learning.run(rows, folder, data.min_per_class, data.label_source)
        if report["result"] == "updated":
            load_ml_assets()
        return report
    finally:
        _training.release()


@router.post("/recommendations/ml")
def recommendations_ml(data: MLRankingInput):
    if len({c.id for c in data.candidates}) != len(data.candidates):
        raise HTTPException(422, "Candidate IDs must be unique")
    try:
        ranked = [{"id": c.id, "similarity": cosine(data.student_vector, c.vector), "distance_km": c.distance_km,
                   "keyword_overlap": c.keyword_overlap, "program": data.program} for c in data.candidates]
    except ValueError as error:
        raise HTTPException(422, str(error)) from error

    def cosine_order(method: str) -> dict:
        rows = [{"id": r["id"], "similarity_score": r["similarity"]} for r in ranked]
        return {"data": sorted(rows, key=lambda c: (-c["similarity_score"], c["id"])), "ranking_method": method, **_identity()}

    use = _slot("test") if data.allow_test_model and test["model"] is not None else _slot("real")
    own = _slot("rotation")
    if own["model"] is not None and data.program in own["card"].get("programs", []):
        use = own
    model, scaler, card = use["model"], use["scaler"], use["card"]
    if model is None or scaler is None or not ranked:
        return cosine_order("cosine_fallback_test_model" if test["model"] is not None and ranked else "cosine_fallback")
    # The model was validated only on the programs it was trained on; any other program (all one-hot columns zero)
    # was never evaluated, so it keeps similarity order until its own labels are trained in.
    if data.program not in card.get("programs", []):
        return cosine_order("cosine_fallback_untrained_program")
    try:
        x = learning.features(ranked, card.get("programs", []), float(card.get("distance_fill", 0.0)),
                              overlap_fill=card.get("overlap_fill"))
        probs = model.predict_proba(scaler.transform(x))[:, 1]
    except Exception as error:
        logger.error("Prediction failed: %s", error)
        return cosine_order("cosine_fallback_error")
    results = [{"id": r["id"], "similarity_score": r["similarity"], "ml_score": float(p)} for r, p in zip(ranked, np.asarray(probs))]
    return {
        "data": sorted(results, key=lambda c: (-c["ml_score"], -c["similarity_score"], c["id"])),
        "ranking_method": "logistic_regression",
        "ranker": {"trained_at": card.get("trained_at"), "model_sha256": card.get("model_sha256"),
                   "synthetic": bool(card.get("synthetic")), "label_source": card.get("label_source") or "judgments"},
        **_identity(),
    }
