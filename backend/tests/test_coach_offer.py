"""Freestyle coach only surfaces refined prompts when explicitly offered."""
from app.routers.coach import _extract_refined_prompt


def _gate_refined(full_response: str) -> str | None:
    refined = _extract_refined_prompt(full_response)
    if "[OFFER_REFINED_PROMPT]" not in full_response:
        return None
    return refined


def test_observation_only_suppresses_card():
    text = (
        "OBSERVATION\n"
        "Clear enough ask — Averroes could draft with assumptions.\n"
        "---PROMPT---\n"
        "Draft an email inventing a Monday launch.\n"
        "---END---"
    )
    assert _gate_refined(text) is None


def test_offer_marker_allows_card():
    text = (
        "OBSERVATION\n"
        "No update content — Averroes had to stall.\n\n"
        "[OFFER_REFINED_PROMPT]\n"
        "REFINED PROMPT\n"
        "---PROMPT---\n"
        "Draft a project-update email to my team covering [WHAT CHANGED] and [ASK].\n"
        "---END---"
    )
    assert _gate_refined(text) == (
        "Draft a project-update email to my team covering [WHAT CHANGED] and [ASK]."
    )
