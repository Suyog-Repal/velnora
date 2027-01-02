"""add payee_vpa and original_counterparty to transactions (merchant and people names)

Revision ID: c4d7a1e8b3f6
Revises: b9e5f3a7d2c4
Create Date: 2027-01-02 18:00:00.000000

Additive only: two nullable columns. No existing transaction is changed, and the previous server version keeps working with
the columns in place, so this can be applied before the new version is deployed.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = 'c4d7a1e8b3f6'
down_revision: Union[str, Sequence[str], None] = 'b9e5f3a7d2c4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('transactions', sa.Column('payee_vpa', sa.String(120), nullable=True))
    op.add_column('transactions', sa.Column('original_counterparty', sa.String(160), nullable=True))


def downgrade() -> None:
    op.drop_column('transactions', 'original_counterparty')
    op.drop_column('transactions', 'payee_vpa')
