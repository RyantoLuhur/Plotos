from fastapi import APIRouter

from app.api.routes import (
    accounts,
    agent,
    health,
    jobs,
    roadmaps,
    runs,
    sharewall,
    uploads,
    users,
    explore,
    realtime,
)

api_router = APIRouter()
api_router.include_router(accounts.router)
api_router.include_router(agent.router)
api_router.include_router(health.router)
api_router.include_router(explore.router)
api_router.include_router(uploads.router)
api_router.include_router(users.router)
api_router.include_router(runs.router)
api_router.include_router(jobs.router)
api_router.include_router(roadmaps.router)
api_router.include_router(sharewall.router)
api_router.include_router(realtime.router)
