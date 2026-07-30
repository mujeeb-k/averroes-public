"""Workshop readiness and prompt extraction."""
from app.routers.coach import _extract_refined_prompt


def test_extract_refined_prompt_primary_delimiters():
    text = (
        "Sharpened to a warm-casual follow-up.\n"
        "---PROMPT---\n"
        "Draft a warm-casual 3-paragraph follow-up email to Sara.\n"
        "---END---\n"
        "[WORKSHOP_READY]"
    )
    assert _extract_refined_prompt(text) == (
        "Draft a warm-casual 3-paragraph follow-up email to Sara."
    )


def test_extract_refined_prompt_missing():
    assert _extract_refined_prompt("1. Tone?\n2. Length?") is None


def test_workshop_ready_rules():
    """Mirror the readiness gate in workshop_respond."""
    def is_ready(prior_exchanges: int, full_response: str) -> bool:
        refined = _extract_refined_prompt(full_response)
        return (
            prior_exchanges >= 1
            and "[WORKSHOP_READY]" in full_response
            and refined is not None
        )

    exchange1 = "1. Tone?\n2. Next steps?\n3. Length?"
    exchange2 = (
        "Sharpened.\n---PROMPT---\nDraft an email to Sara.\n---END---\n[WORKSHOP_READY]"
    )

    assert is_ready(0, exchange1) is False
    assert is_ready(0, exchange2) is False  # still exchange 1 slot
    assert is_ready(1, exchange2) is True
    assert is_ready(1, "---PROMPT---\nx\n---END---") is False  # no READY marker
