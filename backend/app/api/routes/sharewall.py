from fastapi import APIRouter, Depends, Request, status
from sqlalchemy import desc, select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.rate_limit import enforce_rate_limit
from app.db.base import get_db
from app.db.models import ShareWallPost
from app.schemas.sharewall import ShareWallPostCreate, ShareWallPostRead

router = APIRouter(prefix="/sharewall", tags=["sharewall"])


@router.get("/posts", response_model=list[ShareWallPostRead])
def list_posts(limit: int = 60, db: Session = Depends(get_db)) -> list[ShareWallPost]:
    limit = max(1, min(limit, 200))
    return list(
        db.scalars(
            select(ShareWallPost)
            .order_by(desc(ShareWallPost.created_at), desc(ShareWallPost.id))
            .limit(limit)
        )
    )


@router.post(
    "/posts",
    response_model=ShareWallPostRead,
    status_code=status.HTTP_201_CREATED,
)
def create_post(
    payload: ShareWallPostCreate,
    request: Request,
    db: Session = Depends(get_db),
) -> ShareWallPost:
    enforce_rate_limit(
        request,
        bucket="sharewall",
        limit_per_minute=get_settings().public_rate_limit_per_minute,
    )
    post = ShareWallPost(
        full_name=payload.full_name.strip(),
        headline=payload.headline.strip(),
        university=payload.university.strip(),
        major=payload.major.strip(),
        linkedin_url=str(payload.linkedin_url) if payload.linkedin_url else None,
        portfolio_url=str(payload.portfolio_url) if payload.portfolio_url else None,
        skills=payload.skills.strip(),
        description=payload.description.strip(),
        achievement=payload.achievement.strip(),
    )
    db.add(post)
    db.commit()
    db.refresh(post)
    return post
