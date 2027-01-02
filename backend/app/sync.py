"""
Velnora Two-Way Synchronization Engine Router.
Implements:
- POST /api/v1/sync/push: Batch idempotent uploads from client sync queue with atomic conflict resolution and category sync.
- GET /api/v1/sync/pull: Incremental cursor-based synchronization with tombstones, pagination, and category hydration.
- GET /api/v1/sync/status: Sync state and audit counters.
"""

from datetime import datetime, timezone, timedelta
from decimal import Decimal, ROUND_HALF_UP
from enum import Enum
import logging
from typing import Any, Dict, List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
import re

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator
from sqlalchemy import func, or_, select, text
from sqlalchemy.orm import Session

from app.auth import current_user
from app.db.models import Transaction as TransactionModel
from app.db.models import Category as CategoryModel
from app.db.models import User as UserModel
from app.db.models import Budget as BudgetModel
from app.db.models import MerchantAlias as MerchantAliasModel
from app.db.models import ExpectedPayment as ExpectedPaymentModel
from app.db.session import get_db

router = APIRouter(prefix="/api/v1/sync", tags=["sync"])

PAISE_FACTOR = Decimal("100")
PAISE_UNIT = Decimal("1")
CLOCK_SKEW_TOLERANCE = timedelta(seconds=60)
E164_RE = re.compile(r"\+[1-9]\d{7,14}")


# Older Android installations use these local IDs for built-in categories.
LEGACY_LOCAL_CATEGORY_IDS = frozenset({
    "cat-business", "cat-education", "cat-entertainment", "cat-food",
    "cat-freelance", "cat-groceries", "cat-health", "cat-investment",
    "cat-other-exp", "cat-other-inc", "cat-personal-care", "cat-rent",
    "cat-salary", "cat-shopping", "cat-transport", "cat-travel", "cat-utilities",
})


LEDGER_FIELDS = ("capture_source", "account_last4", "bank_name", "payment_app", "possible_duplicate_of", "confidence",
                 "payee_vpa", "original_counterparty")


def ledger_values(payload: "SyncItemPayload") -> dict:
    """Ledger metadata for a new row. An older client that omits these gets the column defaults' meaning."""
    values = {field: getattr(payload, field) for field in LEDGER_FIELDS}
    values["txn_kind"] = payload.txn_kind or "payment"
    values["verification_status"] = payload.verification_status or "verified"
    return values


logger = logging.getLogger(__name__)

INTERNAL_ITEM_ERROR = "The server could not apply this change. It was not rejected and will be retried automatically."
PERMANENT_ERROR_CODES = frozenset({"validation_error", "forbidden", "missing_fields", "not_found", "rejected"})


def classify_item_error(message: Optional[str]) -> str:
    """Stable error_code for a handler-produced per-item error message (internal errors are coded where they occur)."""
    text_ = (message or "").lower()
    if text_.startswith("forbidden") or "cannot be modified" in text_ or "cannot be deleted" in text_:
        return "forbidden"
    if text_.startswith("missing required"):
        return "missing_fields"
    if "not found" in text_:
        return "not_found"
    if text_.startswith("unsupported entity type") or text_.startswith("invalid"):
        return "validation_error"
    return "rejected"


def invalid_item_result(raw: Any, exc: ValidationError) -> "SyncPushItemResult":
    """Per-item result for an item that failed validation. Names the offending fields only, never the submitted values."""
    raw = raw if isinstance(raw, dict) else {}
    fields = sorted({".".join(str(p) for p in err.get("loc", ())) or "item" for err in exc.errors()})
    schema_fields = set(SyncPushItem.model_fields) | {
        f"payload.{field}" for field in SyncItemPayload.model_fields
    }
    logger.warning("sync push validation rejected fields=%s", sorted(set(fields) & schema_fields))
    entity_id: Optional[UUID] = None
    operation: Optional[SyncOperationType] = None
    try:
        entity_id = UUID(str(raw.get("entity_id")))
    except (ValueError, TypeError):
        pass
    try:
        operation = SyncOperationType(raw.get("operation"))
    except ValueError:
        pass
    return SyncPushItemResult(
        operation_id=str(raw.get("operation_id") or ""),
        entity_id=entity_id,
        operation=operation,
        status="error",
        server_version=0,
        error=f"Invalid value for: {', '.join(fields)}"[:300],
        error_code="validation_error",
    )


def find_identity_twin(db: Session, user_id: UUID, payload: "SyncItemPayload") -> Optional[TransactionModel]:
    """
    This user's ACTIVE row for the same payment, by bank reference (or, only when there is no reference, by fingerprint).
    The same rule a create uses to deduplicate, so an id the server answered with can always be found again from the payload.
    Locks the row it returns.
    """
    reference = (payload.reference_id or "").strip()
    fingerprint = (payload.fingerprint or "").strip()
    if reference:
        return db.scalar(
            select(TransactionModel).where(
                TransactionModel.user_id == user_id,
                TransactionModel.reference_id == reference,
                TransactionModel.deleted_at.is_(None),
            ).with_for_update()
        )
    if fingerprint:
        return db.scalar(
            select(TransactionModel).where(
                TransactionModel.user_id == user_id,
                TransactionModel.fingerprint == fingerprint,
                TransactionModel.deleted_at.is_(None),
            ).with_for_update()
        )
    return None


def to_paise(amount: Decimal) -> int:
    """Convert Decimal rupee amount to exact integer paise without floating-point arithmetic."""
    return int((amount * PAISE_FACTOR).quantize(PAISE_UNIT, rounding=ROUND_HALF_UP))


# ==============================================================================
# Pydantic Schemas for Sync Protocol
# ==============================================================================
class SyncOperationType(str, Enum):
    create = "create"
    update = "update"
    delete = "delete"


class SyncItemPayload(BaseModel):
    amount: Optional[Decimal] = Field(default=None, gt=0, decimal_places=2)
    direction: Optional[str] = None
    counterparty: Optional[str] = None
    category: Optional[str] = None
    category_id: Optional[UUID] = None
    description: Optional[str] = ""
    transaction_date: Optional[datetime] = None
    source: Optional[str] = "manual"
    reference_id: Optional[str] = None
    fingerprint: Optional[str] = None
    deleted_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None
    # Category payload fields
    icon: Optional[str] = "tag"
    color: Optional[str] = "#6366f1"
    # Optional transaction details (explicit null clears; absent leaves unchanged)
    merchant_phone: Optional[str] = None
    payment_method: Optional[str] = Field(default=None, max_length=40)
    receipt_remote_id: Optional[str] = Field(default=None, max_length=64)
    location_lat: Optional[float] = Field(default=None, ge=-90, le=90)
    location_lng: Optional[float] = Field(default=None, ge=-180, le=180)
    location_name: Optional[str] = Field(default=None, max_length=200)
    location_address: Optional[str] = None
    location_confirmed: Optional[bool] = None
    # Unified ledger metadata (validated; only an account suffix is accepted)
    txn_kind: Optional[Literal["payment", "refund", "reversal", "transfer", "cash_withdrawal"]] = None
    verification_status: Optional[Literal["detected", "needs_review", "verified", "reconciled"]] = None
    capture_source: Optional[Literal["manual", "sms", "notification", "csv_import"]] = None
    account_last4: Optional[str] = Field(default=None, pattern=r"^\d{3,4}$")
    bank_name: Optional[str] = Field(default=None, max_length=60)
    payment_app: Optional[str] = Field(default=None, max_length=40)
    possible_duplicate_of: Optional[UUID] = None
    confidence: Optional[float] = Field(default=None, ge=0, le=1)
    # Payee identity: UPI ID stated by the bank, and the bank's name when the person renamed only this transaction
    payee_vpa: Optional[str] = Field(default=None, max_length=120)
    original_counterparty: Optional[str] = Field(default=None, max_length=160)
    # Budget / merchant alias payload fields
    amount_paise: Optional[int] = Field(default=None, gt=0)
    match_key: Optional[str] = Field(default=None, max_length=200)
    original_text: Optional[str] = Field(default=None, max_length=200)
    display_name: Optional[str] = Field(default=None, max_length=160)
    # Expected payment payload fields (direction/status are validated in the handler)
    person: Optional[str] = Field(default=None, max_length=80)
    paid_paise: Optional[int] = Field(default=None, ge=0)
    note: Optional[str] = Field(default=None, max_length=200)
    due_date: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    status: Optional[str] = Field(default=None, max_length=12)
    settled_at: Optional[datetime] = None
    payments: Optional[list] = None

    @field_validator("category_id", mode="before")
    @classmethod
    def _normalize_local_category_id(cls, value: Any) -> Any:
        # The separate category name still syncs. Local IDs cannot be server foreign keys.
        if isinstance(value, str) and value in LEGACY_LOCAL_CATEGORY_IDS:
            return None
        return value

    @field_validator("merchant_phone")
    @classmethod
    def _validate_phone(cls, value: Optional[str]) -> Optional[str]:
        if value is None or value == "":
            return None
        if not E164_RE.fullmatch(value):
            raise ValueError("merchant_phone must be E.164 (+ and 8-15 digits)")
        return value


class SyncPushItem(BaseModel):
    operation_id: str
    entity_type: str = "transaction"  # "transaction" | "category"
    entity_id: UUID
    operation: SyncOperationType
    client_version: int = 1
    payload: SyncItemPayload


class SyncPushRequest(BaseModel):
    device_id: Optional[str] = None
    # Each item is validated on its own in sync_push (SyncPushItem.model_validate), so one malformed item is reported as
    # a per-item error instead of rejecting the whole batch with HTTP 422.
    items: List[Dict[str, Any]]


class SyncPullTransaction(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    user_id: UUID
    amount: Decimal
    amount_paise: int
    direction: str
    counterparty: str
    category: str
    category_id: Optional[UUID] = None
    description: str
    transaction_date: datetime
    source: str
    reference_id: Optional[str] = None
    fingerprint: Optional[str] = None
    server_version: int
    sync_revision: Optional[int] = None
    deleted_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime
    merchant_phone: Optional[str] = None
    payment_method: Optional[str] = None
    receipt_remote_id: Optional[str] = None
    location_lat: Optional[float] = None
    location_lng: Optional[float] = None
    location_name: Optional[str] = None
    location_address: Optional[str] = None
    location_confirmed: bool = False
    txn_kind: str = "payment"
    verification_status: str = "verified"
    capture_source: Optional[str] = None
    account_last4: Optional[str] = None
    bank_name: Optional[str] = None
    payment_app: Optional[str] = None
    possible_duplicate_of: Optional[UUID] = None
    confidence: Optional[float] = None
    payee_vpa: Optional[str] = None
    original_counterparty: Optional[str] = None


class SyncPushItemResult(BaseModel):
    operation_id: str
    # The CANONICAL server id. It differs from the pushed id when a create (or an update of an id the server does not
    # know) was matched to an existing row of the same payment by reference / fingerprint; the client re-keys to it.
    # None only for an item too malformed to name its entity.
    entity_id: Optional[UUID] = None
    operation: Optional[SyncOperationType] = None
    status: str  # "synced" | "conflict_resolved" | "conflict_rejected" | "error"
    server_version: int
    updated_at: Optional[datetime] = None
    error: Optional[str] = None
    # Stable machine-readable reason for status "error". Permanent (do not retry unchanged): validation_error, forbidden,
    # missing_fields, not_found, rejected. Retryable: internal_error (the server failed, the item was not rejected).
    error_code: Optional[str] = None
    winning_record: Optional[SyncPullTransaction] = None


class SyncPushResponse(BaseModel):
    results: List[SyncPushItemResult]
    server_time: datetime


class SyncCategoryItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    user_id: Optional[UUID] = None
    name: str
    direction: str
    icon: str
    color: str
    is_system: bool
    created_at: datetime
    updated_at: datetime


class SyncBudgetItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    category: Optional[str] = None
    amount_paise: int
    deleted_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class SyncAliasItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    match_key: str
    original_text: str
    display_name: str
    category: Optional[str] = None
    deleted_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class SyncExpectedItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    person: str
    direction: str
    amount_paise: int
    paid_paise: int
    note: Optional[str] = None
    due_date: Optional[str] = None
    status: str
    settled_at: Optional[datetime] = None
    payments: list = Field(default_factory=list)
    deleted_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class SyncPullResponse(BaseModel):
    expected_payments: List[SyncExpectedItem] = Field(default_factory=list)
    budgets: List[SyncBudgetItem] = Field(default_factory=list)
    merchant_aliases: List[SyncAliasItem] = Field(default_factory=list)
    transactions: List[SyncPullTransaction]
    categories: List[SyncCategoryItem] = Field(default_factory=list)
    categories_complete: bool = True
    server_time: datetime
    next_cursor: Optional[str] = None
    has_more: bool
    total_active_count: int


class SyncStatusResponse(BaseModel):
    server_time: datetime
    user_id: UUID
    active_transactions_count: int
    tombstones_count: int
    latest_server_version: int


# ==============================================================================
# Sync Endpoints Implementation
# ==============================================================================
def _apply_simple_entity(db: Session, user: UserModel, item: SyncPushItem, now: datetime) -> SyncPushItemResult:
    """Idempotent upsert / soft-delete for budgets, merchant aliases and expected payments. Another user's id is always refused."""
    model = {"budget": BudgetModel, "merchant_alias": MerchantAliasModel, "expected_payment": ExpectedPaymentModel}[item.entity_type]
    row = db.scalar(select(model).where(model.id == item.entity_id).with_for_update())

    def result(status_: str, error: Optional[str] = None) -> SyncPushItemResult:
        return SyncPushItemResult(
            operation_id=item.operation_id, entity_id=item.entity_id, operation=item.operation,
            status=status_, server_version=1 if status_ == "synced" else 0, updated_at=now, error=error,
        )

    if row is not None and row.user_id != user.id:
        return result("error", "Forbidden: entity belongs to another user")

    if item.operation == SyncOperationType.delete:
        if row is not None and row.deleted_at is None:
            row.deleted_at = now
            row.updated_at = now
            db.flush()
        return result("synced")

    p = item.payload
    if item.entity_type == "budget":
        if p.amount_paise is None:
            return result("error", "Missing amount_paise for budget")
        values = {"category": (p.category or None), "amount_paise": p.amount_paise}
    elif item.entity_type == "merchant_alias":
        if not p.match_key or not p.display_name:
            return result("error", "Missing match_key/display_name for merchant alias")
        values = {
            "match_key": p.match_key.strip().lower(),
            "original_text": (p.original_text or p.match_key).strip(),
            "display_name": p.display_name.strip(),
            "category": (p.category or None),
        }
    else:
        if not p.person or not p.person.strip() or p.amount_paise is None:
            return result("error", "Missing person/amount_paise for expected payment")
        if (p.direction or "receive") not in ("receive", "pay"):
            return result("error", "Invalid direction for expected payment")
        if (p.status or "pending") not in ("pending", "settled"):
            return result("error", "Invalid status for expected payment")
        values = {
            "person": p.person.strip(),
            "direction": p.direction or "receive",
            "amount_paise": p.amount_paise,
            "paid_paise": p.paid_paise or 0,
            "note": (p.note.strip() if p.note else None),
            "due_date": p.due_date,
            "status": p.status or "pending",
            "settled_at": p.settled_at,
            "payments": p.payments or [],
        }
    if row is None:
        db.add(model(id=item.entity_id, user_id=user.id, created_at=now, updated_at=now, **values))
    else:
        if row.deleted_at is not None:
            return result("synced")  # tombstone wins; no resurrection
        for key, value in values.items():
            setattr(row, key, value)
        row.updated_at = now
    db.flush()
    return result("synced")


@router.post("/push", response_model=SyncPushResponse)
def sync_push(
    request: SyncPushRequest,
    user: UserModel = Depends(current_user),
    db: Session = Depends(get_db),
) -> SyncPushResponse:
    """
    Batch idempotent upload from mobile sync queue.
    Applies operations inside savepoints with explicit conflict resolution:
    - Atomically locks rows using with_for_update() to prevent race conditions.
    - Server version is authoritative: stale client versions cannot silently overwrite newer server data.
    - Tombstone protection: soft-deleted records cannot be resurrected.
    - Clock skew clamping prevents unverified client timestamps from dominating.
    - Supports both transaction and custom category entities.
    """
    results: List[SyncPushItemResult] = []
    now = datetime.now(timezone.utc)

    # Validate item by item: a malformed item gets its own "error" result and the rest of the batch is still applied.
    items: List[SyncPushItem] = []
    for raw in request.items:
        try:
            items.append(SyncPushItem.model_validate(raw))
        except ValidationError as exc:
            results.append(invalid_item_result(raw, exc))

    # Acquire user-level row lock upfront if any transaction operations are in this batch,
    # ensuring serialized revision allocation across the entire request.
    if any(item.entity_type == "transaction" for item in items):
        db.execute(select(UserModel.id).where(UserModel.id == user.id).with_for_update())

    for item in items:
        try:
            with db.begin_nested():
                # ==============================================================
                # 1. CATEGORY SYNC
                # ==============================================================
                if item.entity_type == "category":
                    existing_cat = db.scalar(
                        select(CategoryModel).where(CategoryModel.id == item.entity_id).with_for_update()
                    )

                    if existing_cat and not existing_cat.is_system and existing_cat.user_id != user.id:
                        results.append(
                            SyncPushItemResult(
                                operation_id=item.operation_id,
                                entity_id=item.entity_id,
                                operation=item.operation,
                                status="error",
                                server_version=0,
                                error="Forbidden: category belongs to another user",
                            )
                        )
                        continue

                    if item.operation == SyncOperationType.create:
                        if existing_cat:
                            results.append(
                                SyncPushItemResult(
                                    operation_id=item.operation_id,
                                    entity_id=existing_cat.id,
                                    operation=item.operation,
                                    status="synced",
                                    server_version=1,
                                    updated_at=existing_cat.updated_at,
                                )
                            )
                        else:
                            name = (item.payload.category or item.payload.counterparty or "Custom").strip()
                            direction = (item.payload.direction or "expense").strip()
                            new_cat = CategoryModel(
                                id=item.entity_id,
                                user_id=user.id,
                                name=name,
                                direction=direction,
                                icon=item.payload.icon or "tag",
                                color=item.payload.color or "#6366f1",
                                is_system=False,
                                created_at=now,
                                updated_at=now,
                            )
                            db.add(new_cat)
                            db.flush()
                            results.append(
                                SyncPushItemResult(
                                    operation_id=item.operation_id,
                                    entity_id=new_cat.id,
                                    operation=item.operation,
                                    status="synced",
                                    server_version=1,
                                    updated_at=now,
                                )
                            )

                    elif item.operation == SyncOperationType.update:
                        if not existing_cat:
                            results.append(
                                SyncPushItemResult(
                                    operation_id=item.operation_id,
                                    entity_id=item.entity_id,
                                    operation=item.operation,
                                    status="error",
                                    server_version=0,
                                    error="Category not found",
                                )
                            )
                        elif existing_cat.is_system:
                            results.append(
                                SyncPushItemResult(
                                    operation_id=item.operation_id,
                                    entity_id=existing_cat.id,
                                    operation=item.operation,
                                    status="error",
                                    server_version=1,
                                    error="System categories cannot be modified",
                                )
                            )
                        else:
                            if item.payload.category:
                                existing_cat.name = item.payload.category.strip()
                            if item.payload.direction:
                                existing_cat.direction = item.payload.direction.strip()
                            if item.payload.icon:
                                existing_cat.icon = item.payload.icon.strip()
                            if item.payload.color:
                                existing_cat.color = item.payload.color.strip()
                            existing_cat.updated_at = now
                            db.flush()
                            results.append(
                                SyncPushItemResult(
                                    operation_id=item.operation_id,
                                    entity_id=existing_cat.id,
                                    operation=item.operation,
                                    status="synced",
                                    server_version=2,
                                    updated_at=now,
                                )
                            )

                    elif item.operation == SyncOperationType.delete:
                        if not existing_cat:
                            results.append(
                                SyncPushItemResult(
                                    operation_id=item.operation_id,
                                    entity_id=item.entity_id,
                                    operation=item.operation,
                                    status="synced",
                                    server_version=1,
                                    updated_at=now,
                                )
                            )
                        elif existing_cat.is_system:
                            results.append(
                                SyncPushItemResult(
                                    operation_id=item.operation_id,
                                    entity_id=existing_cat.id,
                                    operation=item.operation,
                                    status="error",
                                    server_version=1,
                                    error="System categories cannot be deleted",
                                )
                            )
                        else:
                            # ON DELETE SET NULL on transactions ensures existing records are never broken
                            db.delete(existing_cat)
                            db.flush()
                            results.append(
                                SyncPushItemResult(
                                    operation_id=item.operation_id,
                                    entity_id=item.entity_id,
                                    operation=item.operation,
                                    status="synced",
                                    server_version=2,
                                    updated_at=now,
                                )
                            )
                    continue

                # ==============================================================
                # 1b. BUDGET / MERCHANT ALIAS SYNC (last-write-wins, soft delete, strictly user-scoped)
                # ==============================================================
                if item.entity_type in ("budget", "merchant_alias", "expected_payment"):
                    results.append(_apply_simple_entity(db, user, item, now))
                    continue

                # ==============================================================
                # 2. TRANSACTION SYNC
                # ==============================================================
                if item.entity_type != "transaction":
                    results.append(
                        SyncPushItemResult(
                            operation_id=item.operation_id,
                            entity_id=item.entity_id,
                            operation=item.operation,
                            status="error",
                            server_version=0,
                            error=f"Unsupported entity type: {item.entity_type}",
                        )
                    )
                    continue

                # Acquire user-level row lock to serialize push modifications per user,
                # ensuring sync_revisions commit in strictly increasing, gap-free order.
                db.execute(select(UserModel.id).where(UserModel.id == user.id).with_for_update())

                # Acquire row-level lock for atomic concurrent update protection
                existing = db.scalar(
                    select(TransactionModel).where(TransactionModel.id == item.entity_id).with_for_update()
                )

                # Strict user isolation check
                if existing and existing.user_id != user.id:
                    results.append(
                        SyncPushItemResult(
                            operation_id=item.operation_id,
                            entity_id=item.entity_id,
                            operation=item.operation,
                            status="error",
                            server_version=0,
                            error="Forbidden: entity belongs to another user",
                        )
                    )
                    continue

                # --------------------------------------------------------------
                # CREATE OPERATION
                # --------------------------------------------------------------
                if item.operation == SyncOperationType.create:
                    if existing:
                        # Idempotent duplicate create (already on server)
                        results.append(
                            SyncPushItemResult(
                                operation_id=item.operation_id,
                                entity_id=existing.id,
                                operation=item.operation,
                                status="synced",
                                server_version=existing.server_version,
                                updated_at=existing.updated_at,
                            )
                        )
                    else:
                        # Deduplication check by reference_id / fingerprint for this user
                        ref_existing = None
                        if item.payload.reference_id and item.payload.reference_id.strip():
                            ref_existing = db.scalar(
                                select(TransactionModel).where(
                                    TransactionModel.user_id == user.id,
                                    TransactionModel.reference_id == item.payload.reference_id.strip(),
                                    TransactionModel.deleted_at.is_(None),
                                )
                            )
                        if not ref_existing and item.payload.fingerprint and item.payload.fingerprint.strip():
                            ref_existing = db.scalar(
                                select(TransactionModel).where(
                                    TransactionModel.user_id == user.id,
                                    TransactionModel.fingerprint == item.payload.fingerprint.strip(),
                                    TransactionModel.deleted_at.is_(None),
                                )
                            )

                        if ref_existing:
                            # Acknowledged existing record without duplicate insertion
                            results.append(
                                SyncPushItemResult(
                                    operation_id=item.operation_id,
                                    entity_id=ref_existing.id,
                                    operation=item.operation,
                                    status="synced",
                                    server_version=ref_existing.server_version,
                                    updated_at=ref_existing.updated_at,
                                )
                            )
                        else:
                            if not item.payload.amount or not item.payload.direction or not item.payload.counterparty or not item.payload.category:
                                results.append(
                                    SyncPushItemResult(
                                        operation_id=item.operation_id,
                                        entity_id=item.entity_id,
                                        operation=item.operation,
                                        status="error",
                                        server_version=0,
                                        error="Missing required fields for create (amount, direction, counterparty, category)",
                                    )
                                )
                                continue

                            amount_paise = to_paise(item.payload.amount)
                            new_tx = TransactionModel(
                                id=item.entity_id,
                                user_id=user.id,
                                amount=item.payload.amount,
                                amount_paise=amount_paise,
                                direction=item.payload.direction.strip(),
                                counterparty=item.payload.counterparty.strip(),
                                category=item.payload.category.strip(),
                                category_id=item.payload.category_id,
                                description=item.payload.description.strip() if item.payload.description else "",
                                transaction_date=item.payload.transaction_date or now,
                                source=item.payload.source or "manual",
                                reference_id=item.payload.reference_id.strip() if item.payload.reference_id else None,
                                fingerprint=item.payload.fingerprint.strip() if item.payload.fingerprint else None,
                                merchant_phone=item.payload.merchant_phone,
                                payment_method=item.payload.payment_method,
                                receipt_remote_id=item.payload.receipt_remote_id,
                                location_lat=item.payload.location_lat,
                                location_lng=item.payload.location_lng,
                                location_name=item.payload.location_name,
                                location_address=item.payload.location_address,
                                location_confirmed=bool(item.payload.location_confirmed),
                                **ledger_values(item.payload),
                                sync_status="synced",
                                server_version=1,
                                created_at=now,
                                updated_at=now,
                            )
                            db.add(new_tx)
                            db.flush()
                            results.append(
                                SyncPushItemResult(
                                    operation_id=item.operation_id,
                                    entity_id=new_tx.id,
                                    operation=item.operation,
                                    status="synced",
                                    server_version=1,
                                    updated_at=now,
                                )
                            )

                # --------------------------------------------------------------
                # UPDATE OPERATION
                # --------------------------------------------------------------
                elif item.operation == SyncOperationType.update:
                    if not existing:
                        # The device may hold this payment under its own id because an earlier create was acknowledged
                        # against an existing row (same reference / fingerprint). Update THAT row (same version rules)
                        # and answer with its id; upserting the device id would store the payment twice.
                        existing = find_identity_twin(db, user.id, item.payload)
                    if not existing:
                        # Upsert if complete record provided
                        if item.payload.amount and item.payload.direction and item.payload.counterparty and item.payload.category:
                            amount_paise = to_paise(item.payload.amount)
                            new_tx = TransactionModel(
                                id=item.entity_id,
                                user_id=user.id,
                                amount=item.payload.amount,
                                amount_paise=amount_paise,
                                direction=item.payload.direction.strip(),
                                counterparty=item.payload.counterparty.strip(),
                                category=item.payload.category.strip(),
                                category_id=item.payload.category_id,
                                description=item.payload.description.strip() if item.payload.description else "",
                                transaction_date=item.payload.transaction_date or now,
                                source=item.payload.source or "manual",
                                reference_id=item.payload.reference_id.strip() if item.payload.reference_id else None,
                                fingerprint=item.payload.fingerprint.strip() if item.payload.fingerprint else None,
                                merchant_phone=item.payload.merchant_phone,
                                payment_method=item.payload.payment_method,
                                receipt_remote_id=item.payload.receipt_remote_id,
                                location_lat=item.payload.location_lat,
                                location_lng=item.payload.location_lng,
                                location_name=item.payload.location_name,
                                location_address=item.payload.location_address,
                                location_confirmed=bool(item.payload.location_confirmed),
                                **ledger_values(item.payload),
                                sync_status="synced",
                                server_version=1,
                                created_at=now,
                                updated_at=now,
                            )
                            db.add(new_tx)
                            db.flush()
                            results.append(
                                SyncPushItemResult(
                                    operation_id=item.operation_id,
                                    entity_id=new_tx.id,
                                    operation=item.operation,
                                    status="synced",
                                    server_version=1,
                                    updated_at=now,
                                )
                            )
                        else:
                            results.append(
                                SyncPushItemResult(
                                    operation_id=item.operation_id,
                                    entity_id=item.entity_id,
                                    operation=item.operation,
                                    status="error",
                                    server_version=0,
                                    error="Transaction not found on server",
                                )
                            )
                    elif existing.deleted_at is not None:
                        # Tombstone protection: Deleted records cannot be resurrected by offline edits
                        results.append(
                            SyncPushItemResult(
                                operation_id=item.operation_id,
                                entity_id=existing.id,
                                operation=item.operation,
                                status="conflict_resolved",
                                server_version=existing.server_version,
                                updated_at=existing.updated_at,
                                error="Record was deleted on server (tombstone wins)",
                                winning_record=existing,
                            )
                        )
                    else:
                        # Stale version protection:
                        # If client version is behind server version, server version is authoritative.
                        # Stale devices cannot silently overwrite newer server data.
                        if item.client_version < existing.server_version:
                            results.append(
                                SyncPushItemResult(
                                    operation_id=item.operation_id,
                                    entity_id=existing.id,
                                    operation=item.operation,
                                    status="conflict_resolved",
                                    server_version=existing.server_version,
                                    updated_at=existing.updated_at,
                                    error="Server version is newer (version mismatch)",
                                    winning_record=existing,
                                )
                            )
                        else:
                            # Client version is current or newer -> apply update
                            if item.payload.amount is not None:
                                existing.amount = item.payload.amount
                                existing.amount_paise = to_paise(item.payload.amount)
                            if item.payload.direction is not None:
                                existing.direction = item.payload.direction.strip()
                            if item.payload.counterparty is not None:
                                existing.counterparty = item.payload.counterparty.strip()
                            if item.payload.category is not None:
                                existing.category = item.payload.category.strip()
                            if item.payload.category_id is not None:
                                existing.category_id = item.payload.category_id
                            if "description" in item.payload.model_fields_set and item.payload.description is not None:
                                existing.description = item.payload.description.strip()
                            if item.payload.transaction_date is not None:
                                existing.transaction_date = item.payload.transaction_date
                            # Detail fields: applied when present in the payload; explicit null clears.
                            for _field in ("merchant_phone", "payment_method", "receipt_remote_id", "location_lat",
                                           "location_lng", "location_name", "location_address"):
                                if _field in item.payload.model_fields_set:
                                    setattr(existing, _field, getattr(item.payload, _field))
                            if "location_confirmed" in item.payload.model_fields_set:
                                existing.location_confirmed = bool(item.payload.location_confirmed)
                            for _field in LEDGER_FIELDS:
                                if _field in item.payload.model_fields_set:
                                    setattr(existing, _field, getattr(item.payload, _field))
                            if item.payload.txn_kind is not None:
                                existing.txn_kind = item.payload.txn_kind
                            if item.payload.verification_status is not None:
                                existing.verification_status = item.payload.verification_status

                            existing.server_version += 1
                            existing.updated_at = now
                            existing.sync_revision = db.scalar(text("SELECT nextval('sync_revision_seq')"))
                            db.flush()
                            results.append(
                                SyncPushItemResult(
                                    operation_id=item.operation_id,
                                    entity_id=existing.id,
                                    operation=item.operation,
                                    status="synced",
                                    server_version=existing.server_version,
                                    updated_at=existing.updated_at,
                                )
                            )

                # --------------------------------------------------------------
                # DELETE OPERATION
                # --------------------------------------------------------------
                elif item.operation == SyncOperationType.delete:
                    # A create that was acknowledged against an existing row (same reference or fingerprint) answered with THAT row's
                    # id, so the device's own id is unknown here. The delete then names the same payment by its identity keys, and
                    # deletes only this user's active row carrying that reference/fingerprint, so it cannot stay active on the server.
                    if not existing:
                        twin = find_identity_twin(db, user.id, item.payload)
                        if twin is not None:
                            twin.deleted_at = now
                            twin.server_version += 1
                            twin.updated_at = now
                            twin.sync_revision = db.scalar(text("SELECT nextval('sync_revision_seq')"))
                            db.flush()
                            results.append(
                                SyncPushItemResult(
                                    operation_id=item.operation_id,
                                    entity_id=twin.id,
                                    operation=item.operation,
                                    status="synced",
                                    server_version=twin.server_version,
                                    updated_at=twin.updated_at,
                                )
                            )
                            continue
                    if not existing:
                        # Idempotent delete: record doesn't exist
                        results.append(
                            SyncPushItemResult(
                                operation_id=item.operation_id,
                                entity_id=item.entity_id,
                                operation=item.operation,
                                status="synced",
                                server_version=1,
                                updated_at=now,
                            )
                        )
                    elif existing.deleted_at is not None:
                        # Already soft-deleted: idempotent
                        results.append(
                            SyncPushItemResult(
                                operation_id=item.operation_id,
                                entity_id=existing.id,
                                operation=item.operation,
                                status="synced",
                                server_version=existing.server_version,
                                updated_at=existing.updated_at,
                            )
                        )
                    else:
                        existing.deleted_at = now
                        existing.server_version += 1
                        existing.updated_at = now
                        existing.sync_revision = db.scalar(text("SELECT nextval('sync_revision_seq')"))
                        db.flush()
                        results.append(
                            SyncPushItemResult(
                                operation_id=item.operation_id,
                                entity_id=existing.id,
                                operation=item.operation,
                                status="synced",
                                server_version=existing.server_version,
                                updated_at=existing.updated_at,
                            )
                        )

        except Exception as e:  # noqa: BLE001 - the savepoint is rolled back; the item is reported, the batch continues
            # Log the cause without SQL text, parameters or payload values (they carry personal financial data).
            logger.error(
                "sync push item failed: %s sqlstate=%s entity_type=%s operation=%s",
                type(getattr(e, "orig", e)).__name__, getattr(getattr(e, "orig", None), "sqlstate", None),
                item.entity_type, item.operation.value,
            )
            results.append(
                SyncPushItemResult(
                    operation_id=item.operation_id,
                    entity_id=item.entity_id,
                    operation=item.operation,
                    status="error",
                    server_version=0,
                    error=INTERNAL_ITEM_ERROR,
                    error_code="internal_error",
                )
            )

    for result in results:
        if result.status == "error" and result.error_code is None:
            result.error_code = classify_item_error(result.error)

    # TEMP-SYNC-DEBUG (remove after diagnosis): one line per push. Counts and codes only, never values.
    _by_status: Dict[str, int] = {}
    _by_code: Dict[str, int] = {}
    for _r in results:
        _by_status[_r.status] = _by_status.get(_r.status, 0) + 1
        if _r.status == "error":
            _by_code[_r.error_code or "none"] = _by_code.get(_r.error_code or "none", 0) + 1
    logger.warning("sync-debug push batch=%d results=%d status=%s error_codes=%s", len(request.items), len(results), _by_status, _by_code)

    db.commit()
    return SyncPushResponse(results=results, server_time=now)


@router.get("/pull", response_model=SyncPullResponse)
def sync_pull(
    since_cursor: Optional[str] = Query(default=None),
    limit: int = Query(default=100, ge=1, le=500),
    include_deleted: bool = Query(default=True),
    user: UserModel = Depends(current_user),
    db: Session = Depends(get_db),
) -> SyncPullResponse:
    """
    Incremental pull endpoint for transactions and categories.
    Supports pagination and safe composite cursor (timestamp + UUID)
    to guarantee no missed records even when multiple items share timestamps.
    Hydrates custom and system categories alongside transactions.
    """
    server_time = datetime.now(timezone.utc)
    stmt = select(TransactionModel).where(TransactionModel.user_id == user.id)

    if not include_deleted:
        stmt = stmt.where(TransactionModel.deleted_at.is_(None))

    if since_cursor and since_cursor.strip() and since_cursor.strip() != "0":
        clean_cursor = since_cursor.strip()
        try:
            cursor_rev = int(clean_cursor)
        except ValueError:
            # Legacy cursors use an ISO timestamp, optionally followed by a UUID.
            ts_part, _, id_part = clean_cursor.partition("|")
            clean_ts = ts_part.replace(" ", "+").replace("Z", "+00:00")
            try:
                cursor_dt = datetime.fromisoformat(clean_ts)
            except ValueError as exc:
                raise HTTPException(status_code=422, detail="Invalid sync cursor") from exc

            cursor_filter = TransactionModel.updated_at > cursor_dt
            if id_part:
                try:
                    cursor_uuid = UUID(id_part)
                except ValueError:
                    pass  # Preserve the legacy timestamp-only fallback.
                else:
                    cursor_filter = or_(
                        cursor_filter,
                        (TransactionModel.updated_at == cursor_dt) & (TransactionModel.id > cursor_uuid),
                    )
            stmt = stmt.where(cursor_filter)
        else:
            if not 0 <= cursor_rev <= 2**63 - 1:
                raise HTTPException(status_code=422, detail="Invalid sync cursor")
            stmt = stmt.where(TransactionModel.sync_revision > cursor_rev)

    # Monotonic deterministic ordering by sync_revision
    stmt = stmt.order_by(TransactionModel.sync_revision.asc(), TransactionModel.id.asc()).limit(limit + 1)
    rows = db.scalars(stmt).all()

    has_more = len(rows) > limit
    selected_rows = rows[:limit] if has_more else rows

    next_cursor = None
    if selected_rows:
        last_item = selected_rows[-1]
        next_cursor = str(last_item.sync_revision)
    elif since_cursor:
        next_cursor = since_cursor

    total_active = db.scalar(
        select(func.count(TransactionModel.id)).where(
            TransactionModel.user_id == user.id,
            TransactionModel.deleted_at.is_(None),
        )
    ) or 0

    # Hydrate user and system categories
    categories_stmt = select(CategoryModel).where(
        or_(CategoryModel.is_system.is_(True), CategoryModel.user_id == user.id)
    ).order_by(CategoryModel.name.asc())
    categories_rows = db.scalars(categories_stmt).all()

    budgets_rows = db.scalars(select(BudgetModel).where(BudgetModel.user_id == user.id)).all()
    alias_rows = db.scalars(select(MerchantAliasModel).where(MerchantAliasModel.user_id == user.id)).all()
    expected_rows = db.scalars(select(ExpectedPaymentModel).where(ExpectedPaymentModel.user_id == user.id)).all()

    return SyncPullResponse(
        budgets=budgets_rows,
        merchant_aliases=alias_rows,
        expected_payments=expected_rows,
        transactions=selected_rows,
        categories=categories_rows,
        categories_complete=True,
        server_time=server_time,
        next_cursor=next_cursor,
        has_more=has_more,
        total_active_count=total_active,
    )


@router.get("/status", response_model=SyncStatusResponse)
def sync_status(
    user: UserModel = Depends(current_user),
    db: Session = Depends(get_db),
) -> SyncStatusResponse:
    """Audit and sync status endpoint."""
    server_time = datetime.now(timezone.utc)
    active_count = db.scalar(
        select(func.count(TransactionModel.id)).where(
            TransactionModel.user_id == user.id,
            TransactionModel.deleted_at.is_(None),
        )
    ) or 0

    tombstone_count = db.scalar(
        select(func.count(TransactionModel.id)).where(
            TransactionModel.user_id == user.id,
            TransactionModel.deleted_at.is_not(None),
        )
    ) or 0

    latest_version = db.scalar(
        select(func.max(TransactionModel.server_version)).where(
            TransactionModel.user_id == user.id,
        )
    ) or 1

    return SyncStatusResponse(
        server_time=server_time,
        user_id=user.id,
        active_transactions_count=active_count,
        tombstones_count=tombstone_count,
        latest_server_version=latest_version,
    )
