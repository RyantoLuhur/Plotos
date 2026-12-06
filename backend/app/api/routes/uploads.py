from fastapi import APIRouter, File, HTTPException, Request, UploadFile, status
from starlette.concurrency import run_in_threadpool

from app.core.config import get_settings
from app.core.rate_limit import enforce_rate_limit
from app.schemas.uploads import (
    CurriculumParseResult,
    CvParseResult,
    ExtractedCourse,
    ExtractedSkill,
)
from app.services.gemini_pdf import (
    GeminiBudgetExceeded,
    GeminiNotConfigured,
    GeminiPdfError,
    InvalidDocumentError,
    parse_curriculum_with_gemini,
    parse_cv_with_gemini,
)
from app.services.llm_requirements import normalize_skill_terms
from app.services.pdf import (
    PdfExtractionError,
    extract_pdf_text,
    infer_course_years,
    normalise_course_years,
    normalise_skill,
)

router = APIRouter(prefix="/uploads", tags=["uploads"])

_PDF_TYPES = {"application/pdf", "application/x-pdf", "application/octet-stream"}


def _gemini_error_detail(exc: GeminiPdfError) -> str:
    if get_settings().environment.strip().lower() == "development" and exc.debug_detail:
        return f"{exc} {exc.debug_detail}"
    return str(exc)


async def _read_pdf(file: UploadFile) -> tuple[bytes, str]:
    filename = file.filename or "upload.pdf"
    if not filename.lower().endswith(".pdf") and file.content_type not in _PDF_TYPES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Only PDF files are accepted.",
        )

    limit = get_settings().max_upload_bytes
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"PDF is larger than {limit // (1024 * 1024)} MB.",
        )
    if not data:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="The file is empty."
        )
    if not data.lstrip().startswith(b"%PDF-"):
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Uploaded file is not a valid PDF document.",
        )
    return data, filename


@router.post("/cv", response_model=CvParseResult)
async def upload_cv(request: Request, file: UploadFile = File(...)) -> CvParseResult:
    enforce_rate_limit(
        request,
        bucket="uploads",
        limit_per_minute=get_settings().public_rate_limit_per_minute,
    )
    data, filename = await _read_pdf(file)
    try:
        parsed = await run_in_threadpool(parse_cv_with_gemini, data)
    except InvalidDocumentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except GeminiNotConfigured as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except GeminiBudgetExceeded as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except GeminiPdfError as exc:
        raise HTTPException(status_code=502, detail=_gemini_error_detail(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - keep provider failures in a safe API response
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gemini CV extraction failed. Check backend logs and model configuration.",
        ) from exc

    canonical_names: dict[str, str] = {}
    if parsed.skills:
        try:
            canonical_names = await run_in_threadpool(
                normalize_skill_terms, [skill.name for skill in parsed.skills]
            )
        except Exception:
            canonical_names = {}

    return CvParseResult(
        filename=filename,
        pages=None,
        text_chars=None,
        name=parsed.name,
        skills=[
            ExtractedSkill.model_validate(
                normalise_skill({
                    **skill.model_dump(by_alias=True),
                    "name": canonical_names.get(skill.name, skill.name),
                    "confirmed": False,
                })
            )
            for skill in parsed.skills
        ],
        education=parsed.education,
        projects=parsed.projects,
        experience=parsed.experience,
        warnings=parsed.warnings,
    )


@router.post("/curriculum", response_model=CurriculumParseResult)
async def upload_curriculum(
    request: Request, file: UploadFile = File(...)
) -> CurriculumParseResult:
    enforce_rate_limit(
        request,
        bucket="uploads",
        limit_per_minute=get_settings().public_rate_limit_per_minute,
    )
    data, filename = await _read_pdf(file)
    try:
        parsed = await run_in_threadpool(parse_curriculum_with_gemini, data)
    except InvalidDocumentError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    except GeminiNotConfigured as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except GeminiBudgetExceeded as exc:
        raise HTTPException(status_code=429, detail=str(exc)) from exc
    except GeminiPdfError as exc:
        raise HTTPException(status_code=502, detail=_gemini_error_detail(exc)) from exc
    except Exception as exc:  # noqa: BLE001 - keep provider failures in a safe API response
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Gemini curriculum extraction failed. Check backend logs and model configuration.",
        ) from exc

    course_dicts = [course.model_dump(by_alias=True) for course in parsed.courses]
    try:
        text, pages = await run_in_threadpool(extract_pdf_text, data)
        course_dicts = infer_course_years(text, course_dicts)
        page_label = f"{filename} ({pages}p)" if pages else filename
        for course in course_dicts:
            if not course.get("sourcePage"):
                course["sourcePage"] = page_label
    except PdfExtractionError:
        # Gemini can still return useful titles for a PDF whose text layer
        # pypdf cannot read. Keep its years, but normalise "3" to "Year 3" so
        # the review selectors can match an option.
        course_dicts = normalise_course_years(course_dicts)
        for course in course_dicts:
            if not course.get("sourcePage"):
                course["sourcePage"] = filename
    parsed.courses = [ExtractedCourse.model_validate(course) for course in course_dicts]

    return CurriculumParseResult(
        filename=filename,
        pages=None,
        text_chars=None,
        courses=parsed.courses,
        warnings=(
            parsed.warnings
            if parsed.courses
            else parsed.warnings or ["No course titles were found in the provided curriculum."]
        ),
    )
