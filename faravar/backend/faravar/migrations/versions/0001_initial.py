"""Initial schema: 24 reference tables, guards, rules and seed."""
from importlib.resources import files

from alembic import op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    raw = op.get_bind().connection.dbapi_connection
    for name in ("01_core", "02_reference", "03_rules", "04_functions", "05_seed"):
        raw.execute(files("faravar").joinpath("sql", f"{name}.sql").read_text(encoding="utf-8"))
    raw.execute("SET search_path = public")


def downgrade() -> None:
    raise RuntimeError("History is never dropped. Restore a backup instead.")
