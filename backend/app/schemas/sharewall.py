from datetime import datetime

from pydantic import Field, HttpUrl

from app.schemas.common import CamelModel


class ShareWallPostCreate(CamelModel):
    full_name: str = Field(min_length=1, max_length=160)
    headline: str = Field(default="", max_length=200)
    university: str = Field(default="", max_length=200)
    major: str = Field(default="", max_length=200)
    linkedin_url: HttpUrl | None = None
    portfolio_url: HttpUrl | None = None
    skills: str = Field(default="", max_length=500)
    description: str = Field(default="", max_length=2000)
    achievement: str = Field(default="", max_length=2000)


class ShareWallPostRead(CamelModel):
    id: str
    full_name: str
    headline: str
    university: str
    major: str
    linkedin_url: str | None = None
    portfolio_url: str | None = None
    skills: str
    description: str
    achievement: str
    created_at: datetime
