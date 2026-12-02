import atexit
import os
import threading
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker, declarative_base, Session as SessionClass

BASE_DIR = os.path.abspath(os.path.dirname(__file__))
DB_DIR = os.path.join(BASE_DIR, "db_storage")
DB_FILE = os.path.join(DB_DIR, "rainbow_erp.db")

os.makedirs(DB_DIR, exist_ok=True)

SQLALCHEMY_DATABASE_URL = f"sqlite:///{DB_FILE}"

engine = create_engine(
    SQLALCHEMY_DATABASE_URL,
    connect_args={"check_same_thread": False, "timeout": 15},
)
SessionLocal = sessionmaker(class_=SessionClass, autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()

# Periodic & write-batched CSV backup state
CSV_SYNC_INTERVAL_SECONDS = 300  # 5 minutes
CSV_SYNC_WRITE_THRESHOLD = 10    # or every 10th committed write

_sync_state_lock = threading.Lock()
_sync_exec_lock = threading.Lock()
_wake_event = threading.Event()
_stop_event = threading.Event()
_worker_thread = None

_db_dirty = False
_write_count = 0


def mark_db_dirty():
    """Mark database as having uncommitted-to-CSV writes and wake worker on threshold."""
    global _db_dirty, _write_count
    should_wake = False
    with _sync_state_lock:
        _db_dirty = True
        _write_count += 1
        if _write_count >= CSV_SYNC_WRITE_THRESHOLD:
            should_wake = True
    if should_wake:
        _wake_event.set()


def flush_csv_sync_if_dirty() -> bool:
    """Run CSV export if any writes occurred since the last export."""
    global _db_dirty, _write_count
    with _sync_state_lock:
        if not _db_dirty:
            return False
        _db_dirty = False
        _write_count = 0

    with _sync_exec_lock:
        db = SessionLocal()
        try:
            from db_sync import sync_db_to_csv
            sync_db_to_csv(db)
            print("[SYNC ENGINE LOG] CSV backup synced successfully.")
            return True
        except Exception as e:
            print(f"[SYNC ENGINE LOG] CSV backup skipped: {e}")
            with _sync_state_lock:
                _db_dirty = True
            return False
        finally:
            db.close()


def _csv_sync_loop():
    while not _stop_event.is_set():
        _wake_event.wait(timeout=CSV_SYNC_INTERVAL_SECONDS)
        _wake_event.clear()
        if _stop_event.is_set():
            break
        flush_csv_sync_if_dirty()


def start_csv_sync_worker():
    """Start the background 5-minute / 10-write CSV backup worker thread."""
    global _worker_thread
    if _worker_thread is not None and _worker_thread.is_alive():
        return
    _stop_event.clear()
    _wake_event.clear()
    _worker_thread = threading.Thread(
        target=_csv_sync_loop,
        name="csv-backup-worker",
        daemon=True,
    )
    _worker_thread.start()


def stop_and_flush_csv_sync():
    """Flush any pending CSV changes synchronously and stop the worker thread."""
    _stop_event.set()
    _wake_event.set()
    if _worker_thread is not None and _worker_thread.is_alive():
        _worker_thread.join(timeout=5)
    flush_csv_sync_if_dirty()


@event.listens_for(SessionClass, "before_flush")
def _track_session_writes(session, flush_context, instances):
    if session.new or session.dirty or session.deleted:
        session.info["_had_writes"] = True


@event.listens_for(SessionClass, "after_commit")
def _on_session_commit(session):
    if session.info.pop("_had_writes", False):
        mark_db_dirty()


@event.listens_for(SessionClass, "after_rollback")
def _on_session_rollback(session):
    session.info.pop("_had_writes", None)


atexit.register(stop_and_flush_csv_sync)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
