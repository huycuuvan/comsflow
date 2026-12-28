"""Append-only monthly plan and action revisions."""
import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, UniqueConstraint, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from .models import Base, WorkspaceScoped


class PlanningRevision(WorkspaceScoped, Base):
    __tablename__ = "finance_planning_revisions"
    __table_args__ = (UniqueConstraint("workspace_id", "month", "channel", "item", "version"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    month: Mapped[str] = mapped_column(String(7))
    channel: Mapped[str] = mapped_column(String(10))
    item: Mapped[str] = mapped_column(String(36))  # "budget" or action UUID
    version: Mapped[int]
    payload: Mapped[dict] = mapped_column(JSONB)
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
