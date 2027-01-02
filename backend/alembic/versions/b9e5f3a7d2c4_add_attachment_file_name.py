"""add file_name to transaction_attachments (PDF attachments keep their name)

Revision ID: b9e5f3a7d2c4
Revises: a8d4e2f6c1b3
Create Date: 2027-01-02 12:00:00.000000

Additive only: one nullable column. Existing attachments are not touched, and the previous server version keeps working
with the column in place, so this can be applied before the new version is deployed.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = 'b9e5f3a7d2c4'
down_revision: Union[str, Sequence[str], None] = 'a8d4e2f6c1b3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('transaction_attachments', sa.Column('file_name', sa.String(160), nullable=True))


def downgrade() -> None:
    op.drop_column('transaction_attachments', 'file_name')
