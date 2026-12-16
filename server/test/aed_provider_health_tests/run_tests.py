#!/usr/bin/env python3
"""Run the packaged tests with socket creation and subprocess launch disabled."""

from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT.parents[1] / "scripts"))

if __name__ == "__main__":
    with patch("socket.socket", side_effect=AssertionError("offline test attempted a socket")), \
         patch("subprocess.Popen", side_effect=AssertionError("offline test attempted a subprocess")):
        suite = unittest.defaultTestLoader.discover(str(ROOT), top_level_dir=str(ROOT.parent))
        result = unittest.TextTestRunner(verbosity=2).run(suite)
    raise SystemExit(0 if result.wasSuccessful() else 1)
