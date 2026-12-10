"""Test double for sopdemo/finder/finder.py index <pool>: writes <pool>/index.md (no model call)."""
import os, sys
assert sys.argv[1] == "index"
open(os.path.join(sys.argv[2], "index.md"), "w").write("index\n")
