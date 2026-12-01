import pytest

from app.db.base import Base
from app.db.init_db import init_db
from app.db.session import get_db
from app.main import app
from tests.helpers import TestingSessionLocal, test_engine


@pytest.fixture(autouse=True)
def reset_test_db():
    Base.metadata.drop_all(bind=test_engine)
    Base.metadata.create_all(bind=test_engine)

    from app.db import init_db as init_db_module

    orig_engine = init_db_module.engine
    init_db_module.engine = test_engine
    try:
        with TestingSessionLocal() as db:
            init_db(db)
    finally:
        init_db_module.engine = orig_engine

    def override_get_db():
        db = TestingSessionLocal()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    yield
    app.dependency_overrides.clear()
