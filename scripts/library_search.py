#!/usr/bin/env python3
"""Search the local music library. Thin wrapper over library_index (tag index
built from the library folder; no MPD needed, same on Linux and Windows)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import library_index


def search(q):
    return library_index.search(q)
