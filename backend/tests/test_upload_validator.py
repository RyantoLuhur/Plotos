"""Tests for LLM-based CV and curriculum document validation on upload."""

from __future__ import annotations

import pytest

from app.services import gemini_pdf
from app.services.gemini_pdf import (
    InvalidDocumentError,
    _LlmCourse,
    _LlmCurriculumExtraction,
    _LlmCvExtraction,
    _LlmCvSkill,
)


def test_parse_cv_rejects_unrelated_document(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        gemini_pdf,
        "_generate_pdf",
        lambda data, prompt, schema: _LlmCvExtraction(
            is_valid_cv=False,
            detected_document_type="invoice",
            rejection_reason="This file appears to be an invoice, not a CV or resume. Please upload a CV PDF.",
        ),
    )

    with pytest.raises(InvalidDocumentError) as exc_info:
        gemini_pdf.parse_cv_with_gemini(b"%PDF-1.4 fake")

    assert "invoice" in str(exc_info.value).lower()
    assert exc_info.value.detected_type == "invoice"


def test_parse_cv_rejects_with_fallback_message(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        gemini_pdf,
        "_generate_pdf",
        lambda data, prompt, schema: _LlmCvExtraction(
            is_valid_cv=False,
            detected_document_type="food recipe",
            rejection_reason="",
        ),
    )

    with pytest.raises(InvalidDocumentError) as exc_info:
        gemini_pdf.parse_cv_with_gemini(b"%PDF-1.4 fake")

    assert "food recipe" in str(exc_info.value).lower()
    assert "cv or resume" in str(exc_info.value).lower()


def test_parse_curriculum_rejects_unrelated_document(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        gemini_pdf,
        "_generate_pdf",
        lambda data, prompt, schema: _LlmCurriculumExtraction(
            is_valid_curriculum=False,
            detected_document_type="CV/resume",
            rejection_reason="This file appears to be a personal CV rather than a university curriculum.",
        ),
    )

    with pytest.raises(InvalidDocumentError) as exc_info:
        gemini_pdf.parse_curriculum_with_gemini(b"%PDF-1.4 fake")

    assert "curriculum" in str(exc_info.value).lower()
    assert exc_info.value.detected_type == "CV/resume"


def test_upload_cv_endpoint_returns_422_for_invalid_document(
    client, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        gemini_pdf,
        "_generate_pdf",
        lambda data, prompt, schema: _LlmCvExtraction(
            is_valid_cv=False,
            detected_document_type="receipt",
            rejection_reason="This file looks like a shopping receipt. Please upload your CV or resume PDF.",
        ),
    )

    response = client.post(
        "/api/uploads/cv",
        files={"file": ("random.pdf", b"%PDF-1.4 fake receipt", "application/pdf")},
    )
    assert response.status_code == 422
    assert "shopping receipt" in response.json()["detail"].lower()


def test_upload_curriculum_endpoint_returns_422_for_invalid_document(
    client, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        gemini_pdf,
        "_generate_pdf",
        lambda data, prompt, schema: _LlmCurriculumExtraction(
            is_valid_curriculum=False,
            detected_document_type="personal CV",
            rejection_reason="This file looks like a personal CV. Please upload a university curriculum or syllabus PDF.",
        ),
    )

    response = client.post(
        "/api/uploads/curriculum",
        files={"file": ("cv.pdf", b"%PDF-1.4 fake cv", "application/pdf")},
    )
    assert response.status_code == 422
    assert "university curriculum" in response.json()["detail"].lower()


def test_upload_endpoints_accept_valid_documents(
    client, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(
        gemini_pdf,
        "_generate_pdf",
        lambda data, prompt, schema: (
            _LlmCvExtraction(
                is_valid_cv=True,
                detected_document_type="CV/resume",
                name="Ada Lovelace",
                skills=[_LlmCvSkill(name="Python", level="Intermediate")],
            )
            if schema is _LlmCvExtraction
            else _LlmCurriculumExtraction(
                is_valid_curriculum=True,
                detected_document_type="university curriculum",
                courses=[_LlmCourse(course_name="Machine Learning", year="Year 3")],
            )
        ),
    )

    cv_resp = client.post(
        "/api/uploads/cv",
        files={"file": ("ada_cv.pdf", b"%PDF-1.4 valid cv", "application/pdf")},
    )
    assert cv_resp.status_code == 200
    assert cv_resp.json()["name"] == "Ada Lovelace"

    curr_resp = client.post(
        "/api/uploads/curriculum",
        files={"file": ("syllabus.pdf", b"%PDF-1.4 valid syllabus", "application/pdf")},
    )
    assert curr_resp.status_code == 200
    assert curr_resp.json()["courses"][0]["courseName"] == "Machine Learning"


def test_upload_rejects_fake_pdf_magic_bytes_and_oversized_payload(
    client, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.core.config import get_settings

    bad_magic = client.post(
        "/api/uploads/cv",
        files={"file": ("evil.pdf", b"#!/bin/sh\nrm -rf /", "application/pdf")},
    )
    assert bad_magic.status_code == 415
    assert "valid pdf" in bad_magic.json()["detail"].lower()

    settings = get_settings()
    monkeypatch.setattr(settings, "max_upload_bytes", 16)
    oversized = client.post(
        "/api/uploads/cv",
        files={"file": ("big.pdf", b"%PDF-1.4 " + b"A" * 64, "application/pdf")},
    )
    assert oversized.status_code == 413
