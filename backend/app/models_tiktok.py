"""TikTok Shops linked through TikToday. The server has one TikToday account for every workspace, so each shop is owned by
exactly one workspace and only that workspace reads it."""
from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import (BigInteger, Boolean, Date, DateTime, ForeignKey, ForeignKeyConstraint, Index, Integer,
                        PrimaryKeyConstraint, String, Text, UniqueConstraint, func)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from .core.db import Base
from .models import WorkspaceScoped


class TikTokShop(WorkspaceScoped, Base):
    __tablename__ = "tiktok_shops"
    shop_id: Mapped[str] = mapped_column(String(32), primary_key=True)  # TikToday's id
    name: Mapped[str] = mapped_column(String(200), default="")
    region: Mapped[str] = mapped_column(String(10), default="")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)  # off: the app reads nothing from it
    linked: Mapped[bool] = mapped_column(Boolean, default=True)  # still on the TikToday account at the last check
    removed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)  # kept, so it stays this workspace's


class TikTokLink(WorkspaceScoped, Base):
    """An authorisation link this workspace asked for. A shop that authorises inside its window is this workspace's."""
    __tablename__ = "tiktok_links"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class TikTokProductCode(WorkspaceScoped, Base):
    """Which internal product a TikTok product is, chosen once: TikTok only knows its own ids and titles."""
    __tablename__ = "tiktok_product_codes"
    __table_args__ = (PrimaryKeyConstraint("workspace_id", "product_id"),)
    product_id: Mapped[str] = mapped_column(String(32))
    code: Mapped[str] = mapped_column(String(90))


class TikTokSalesShop(WorkspaceScoped, Base):
    """A shop whose orders count as sales. Off unless chosen, so a test shop never reaches the forecast."""
    __tablename__ = "tiktok_sales_shops"
    shop_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    synced_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)


# ------------------------------------------------ data read from TikTok Shop, kept so screens never re-read it
# Money is whole VND. No buyer name, phone or address is stored: only the province and a one-way hash of the buyer id.


class TikTokOrder(WorkspaceScoped, Base):
    __tablename__ = "tt_orders"
    __table_args__ = (PrimaryKeyConstraint("workspace_id", "shop_id", "order_id"),
                      Index("ix_tt_orders_day", "workspace_id", "order_day", "shop_id"),
                      Index("ix_tt_orders_cancel", "workspace_id", "shop_id", "cancel_time"))
    shop_id: Mapped[str] = mapped_column(String(32))
    order_id: Mapped[str] = mapped_column(String(64))
    order_day: Mapped[date] = mapped_column(Date)  # Vietnam day the order was placed
    create_time: Mapped[int] = mapped_column(BigInteger)
    status: Mapped[str] = mapped_column(String(40))
    cancel_time: Mapped[int] = mapped_column(BigInteger, default=0)
    delivery_time: Mapped[int] = mapped_column(BigInteger, default=0)
    collection_time: Mapped[int] = mapped_column(BigInteger, default=0)
    shipping_provider: Mapped[str] = mapped_column(String(200), default="")
    cancel_reason: Mapped[str] = mapped_column(String(500), default="")
    cancel_initiator: Mapped[str] = mapped_column(String(40), default="")
    province: Mapped[str] = mapped_column(String(60), default="")
    buyer_key: Mapped[str] = mapped_column(String(64), default="")


class TikTokOrderItem(WorkspaceScoped, Base):
    __tablename__ = "tt_order_items"
    __table_args__ = (PrimaryKeyConstraint("workspace_id", "shop_id", "order_id", "line_no"),
                      ForeignKeyConstraint(["workspace_id", "shop_id", "order_id"],
                                           ["tt_orders.workspace_id", "tt_orders.shop_id", "tt_orders.order_id"],
                                           ondelete="CASCADE"))
    shop_id: Mapped[str] = mapped_column(String(32))
    order_id: Mapped[str] = mapped_column(String(64))
    line_no: Mapped[int] = mapped_column(Integer)
    item_id: Mapped[str] = mapped_column(String(64), default="")
    product_id: Mapped[str] = mapped_column(String(32), default="")
    product_name: Mapped[str] = mapped_column(String(300), default="")
    sku_id: Mapped[str] = mapped_column(String(64), default="")
    sku_name: Mapped[str] = mapped_column(String(500), default="")
    seller_sku: Mapped[str] = mapped_column(String(100), default="")
    quantity: Mapped[int | None] = mapped_column(Integer, default=None)
    sale_price: Mapped[int | None] = mapped_column(BigInteger, default=None)
    return_quantity: Mapped[int | None] = mapped_column(Integer, default=None)
    display_status: Mapped[str] = mapped_column(String(60), default="")
    package_status: Mapped[str] = mapped_column(String(60), default="")
    return_status: Mapped[str] = mapped_column(String(60), default="")
    refund_status: Mapped[str] = mapped_column(String(60), default="")
    line_status: Mapped[str] = mapped_column(String(60), default="")
    sku_image: Mapped[str] = mapped_column(Text, default="")
    product_image: Mapped[str] = mapped_column(Text, default="")
    shipping_provider: Mapped[str] = mapped_column(String(200), default="")
    cancel_reason: Mapped[str] = mapped_column(String(500), default="")
    cancel_user: Mapped[str] = mapped_column(String(40), default="")


class TikTokStatement(WorkspaceScoped, Base):
    __tablename__ = "tt_statements"
    __table_args__ = (PrimaryKeyConstraint("workspace_id", "shop_id", "statement_id"),
                      Index("ix_tt_statements_day", "workspace_id", "statement_day", "shop_id"))
    shop_id: Mapped[str] = mapped_column(String(32))
    statement_id: Mapped[str] = mapped_column(String(32))
    statement_day: Mapped[date] = mapped_column(Date)
    settlement: Mapped[int] = mapped_column(BigInteger)  # total on the platform, advances included
    fee_amount: Mapped[int] = mapped_column(BigInteger, default=0)
    revenue_amount: Mapped[int] = mapped_column(BigInteger, default=0)
    shipping_amount: Mapped[int] = mapped_column(BigInteger, default=0)
    adjustment_amount: Mapped[int] = mapped_column(BigInteger, default=0)
    payment_status: Mapped[str] = mapped_column(String(40), default="")
    tx_count: Mapped[int] = mapped_column(Integer, default=0)
    net: Mapped[int] = mapped_column(BigInteger, default=0)  # operating amount, advances excluded
    revenue: Mapped[int] = mapped_column(BigInteger, default=0)
    review: Mapped[int] = mapped_column(Integer, default=0)


class TikTokTransaction(WorkspaceScoped, Base):
    """One settled operating transaction of a statement (cash advances are not operations and are not kept)."""
    __tablename__ = "tt_transactions"
    __table_args__ = (PrimaryKeyConstraint("workspace_id", "shop_id", "transaction_id"),
                      Index("ix_tt_transactions_order", "workspace_id", "shop_id", "order_id"),
                      Index("ix_tt_transactions_statement", "workspace_id", "shop_id", "statement_id"),
                      Index("ix_tt_transactions_day", "workspace_id", "statement_day", "shop_id"))
    shop_id: Mapped[str] = mapped_column(String(32))
    transaction_id: Mapped[str] = mapped_column(String(64))
    statement_id: Mapped[str] = mapped_column(String(32))
    statement_day: Mapped[date] = mapped_column(Date)
    position: Mapped[int] = mapped_column(Integer)
    order_id: Mapped[str] = mapped_column(String(64), default="")
    order_day: Mapped[date | None] = mapped_column(Date, default=None)
    type: Mapped[str] = mapped_column(String(80))
    label: Mapped[str | None] = mapped_column(String(120), default=None)
    settlement: Mapped[int] = mapped_column(BigInteger)
    revenue: Mapped[int] = mapped_column(BigInteger, default=0)
    shipping: Mapped[int] = mapped_column(BigInteger, default=0)
    adjustment: Mapped[int] = mapped_column(BigInteger, default=0)
    fee: Mapped[int] = mapped_column(BigInteger, default=0)
    seller_discount: Mapped[int] = mapped_column(BigInteger, default=0)
    fees: Mapped[list] = mapped_column(JSONB, default=list)  # [{"name", "amount"}]
    shipping_parts: Mapped[dict] = mapped_column(JSONB, default=dict)
    ads_parts: Mapped[dict] = mapped_column(JSONB, default=dict)


class TikTokPending(WorkspaceScoped, Base):
    """An estimate TikTok gives before an order is settled; replaced every time its order day is read again."""
    __tablename__ = "tt_pending"
    __table_args__ = (PrimaryKeyConstraint("workspace_id", "shop_id", "transaction_id"),
                      Index("ix_tt_pending_day", "workspace_id", "order_day", "shop_id"),
                      Index("ix_tt_pending_order", "workspace_id", "shop_id", "order_id"))
    shop_id: Mapped[str] = mapped_column(String(32))
    transaction_id: Mapped[str] = mapped_column(String(64))
    order_day: Mapped[date] = mapped_column(Date)
    order_id: Mapped[str] = mapped_column(String(64))
    net: Mapped[int] = mapped_column(BigInteger)
    revenue: Mapped[int] = mapped_column(BigInteger)
    components: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True), default=None)  # fees, shipping, adjustment


class TikTokPayment(WorkspaceScoped, Base):
    """The transfer TikTok made (or will make) for a statement. Statements paid together share ``payment_id``."""
    __tablename__ = "tt_payments"
    __table_args__ = (PrimaryKeyConstraint("workspace_id", "shop_id", "statement_id"),
                      Index("ix_tt_payments_day", "workspace_id", "paid_day"))
    shop_id: Mapped[str] = mapped_column(String(32))
    statement_id: Mapped[str] = mapped_column(String(32))
    payment_id: Mapped[str] = mapped_column(String(64), default="")
    status: Mapped[str] = mapped_column(String(40), default="")
    paid_day: Mapped[date | None] = mapped_column(Date, default=None)
    amount: Mapped[int] = mapped_column(BigInteger, default=0)


class TikTokDaily(WorkspaceScoped, Base):
    """Report figures of one order day, worked out from the tables above so that a screen only adds days up. ``kind``
    'day' holds the totals; the other kinds hold the order lines a drawer asks for. Rebuilt whenever the day's data, the
    cost prices or the calculation change (``version``); safe to empty at any time."""
    __tablename__ = "tt_daily"
    __table_args__ = (PrimaryKeyConstraint("workspace_id", "day", "kind", "name"),)
    day: Mapped[date] = mapped_column(Date)
    kind: Mapped[str] = mapped_column(String(10))  # day | product | fee | shipping | adjust
    name: Mapped[str] = mapped_column(String(200), default="")
    version: Mapped[str] = mapped_column(String(40))
    built_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    data: Mapped[dict | list] = mapped_column(JSONB(none_as_null=True))


class TikTokSyncDay(WorkspaceScoped, Base):
    """What has been read: a day with no order or statement is still a day that was read."""
    __tablename__ = "tt_sync_days"
    __table_args__ = (PrimaryKeyConstraint("workspace_id", "shop_id", "kind", "day"),)
    shop_id: Mapped[str] = mapped_column(String(32))
    kind: Mapped[str] = mapped_column(String(8))  # orders (by day placed) | bills (by statement day)
    day: Mapped[date] = mapped_column(Date)
    synced_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    review: Mapped[int] = mapped_column(Integer, default=0)  # pending adjustments that name no order


class TikTokSyncJob(WorkspaceScoped, Base):
    """One press of the sync button. Its tasks are the queue."""
    __tablename__ = "tt_sync_jobs"
    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    date_from: Mapped[date] = mapped_column(Date)
    date_to: Mapped[date] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(12))  # running | done | failed | cancelled
    created_by: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), default=None)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)


class TikTokSyncTask(WorkspaceScoped, Base):
    """One shop, one day, one kind: small enough to save on its own and to try again."""
    __tablename__ = "tt_sync_tasks"
    __table_args__ = (UniqueConstraint("job_id", "shop_id", "kind", "day", name="uq_tt_sync_task"),
                      Index("ix_tt_sync_tasks_queue", "status", "run_after", "id"),
                      Index("ix_tt_sync_tasks_job", "job_id", "status"))
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    job_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tt_sync_jobs.id", ondelete="CASCADE"))
    shop_id: Mapped[str] = mapped_column(String(32))
    kind: Mapped[str] = mapped_column(String(8))
    day: Mapped[date] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(10), default="queued")  # queued | running | done | failed | cancelled
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    run_after: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=None)
    error: Mapped[str] = mapped_column(Text, default="")
