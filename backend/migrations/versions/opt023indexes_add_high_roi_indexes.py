"""add high-ROI indexes and explore result column

Revision ID: opt023indexes
Revises: e72accounts01
Create Date: 2026-12-13 00:00:00.000000

OPT-023: bring Alembic in line with the query-driven indexes added in
``models.py`` (OPT-011) and the persisted ``explore_runs.result`` payload.
"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "opt023indexes"
down_revision: Union[str, None] = "e72accounts01"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _has_column(table: str, column: str) -> bool:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    return any(col["name"] == column for col in inspector.get_columns(table))


def upgrade() -> None:
    # explore_runs.result was added to the model but never migrated.
    if not _has_column("explore_runs", "result"):
        op.add_column("explore_runs", sa.Column("result", sa.JSON(), nullable=True))

    op.create_index(
        "ix_analysis_runs_user_status", "analysis_runs", ["user_id", "status"], if_not_exists=True
    )
    op.create_index(
        "ix_skill_gaps_user_job", "skill_gaps", ["user_id", "job_id"], if_not_exists=True
    )
    op.create_index(
        "ix_learning_links_task_id", "learning_links", ["task_id"], if_not_exists=True
    )
    op.create_index("ix_courses_user_id", "courses", ["user_id"], if_not_exists=True)


def downgrade() -> None:
    op.drop_index("ix_courses_user_id", table_name="courses")
    op.drop_index("ix_learning_links_task_id", table_name="learning_links")
    op.drop_index("ix_skill_gaps_user_job", table_name="skill_gaps")
    op.drop_index("ix_analysis_runs_user_status", table_name="analysis_runs")
    if _has_column("explore_runs", "result"):
        op.drop_column("explore_runs", "result")
