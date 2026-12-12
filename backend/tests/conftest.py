import os
import tempfile
from pathlib import Path

# O banco de teste fica numa pasta temporária. Precisa ser definido antes de importar o app.
_TMP = tempfile.mkdtemp(prefix="oh-my-roadmap-test-")
os.environ["DB_PATH"] = str(Path(_TMP) / "roadmap.db")
os.environ.setdefault("STATIC_DIR", str(Path(_TMP) / "static"))
