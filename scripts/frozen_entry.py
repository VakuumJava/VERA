"""Frozen backend entry: dispatch multiprocessing children before importing the API."""

import multiprocessing

if __name__ == "__main__":
    multiprocessing.freeze_support()
    from vera.__main__ import main

    main()
