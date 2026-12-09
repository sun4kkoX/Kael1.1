import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent

load_dotenv(BASE_DIR / ".env")

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "").strip()

# External AI is opt-in. Offline mode avoids unexpected provider charges.
KAEL_AI_MODE = os.getenv("KAEL_AI_MODE", "offline").strip().lower()
if KAEL_AI_MODE not in {"offline", "gemini"}:
    KAEL_AI_MODE = "offline"


SUPABASE_URL = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
SUPABASE_PUBLISHABLE_KEY = os.getenv(
    "SUPABASE_PUBLISHABLE_KEY", ""
).strip()


# Server-only key used exclusively for trusted archive metadata/snapshot inserts.
# Never expose this value in a NEXT_PUBLIC_* variable or browser bundle.
SUPABASE_SECRET_KEY = (
    os.getenv("SUPABASE_SECRET_KEY", "").strip()
    or os.getenv("SUPABASE_SERVICE_ROLE_KEY", "").strip()
)
