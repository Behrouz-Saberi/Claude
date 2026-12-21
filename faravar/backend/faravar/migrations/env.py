from alembic import context
from sqlalchemy import create_engine, pool

from faravar.config import get_settings

with create_engine(get_settings().owner_dsn, poolclass=pool.NullPool).connect() as connection:
    context.configure(connection=connection, transactional_ddl=True)
    with context.begin_transaction():
        context.run_migrations()
