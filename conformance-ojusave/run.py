"""Launch the outside runner with `python3 -I`.

-I leaves the current directory and PYTHONPATH out of sys.path, so the runner
package and this adapter are added here, after the standard library.

    python3 -I run.py /path/to/mcp-call-outcome --iterations 10 --out x.json
    python3 -I run.py /path/to/mcp-call-outcome --adapter demo_adapter:make_adapter ...
"""
from pathlib import Path
import sys

repo = Path(sys.argv[1]).resolve()
sys.path.append(str(repo))
sys.path.append(str(Path(__file__).resolve().parent))
sys.argv = ["conformance"] + sys.argv[2:]

from conformance.__main__ import main  # noqa: E402

raise SystemExit(main())
