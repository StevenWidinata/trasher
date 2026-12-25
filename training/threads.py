"""Photo loading with threads instead of processes, and a memory guard.

On Windows every loader process reserves over 1 GB just to import CUDA. Next
to other big programs that can exhaust the memory of the whole computer.
Pillow and torch release the GIL while they decode and resize, so threads do.
"""

from __future__ import annotations

import ctypes
import os
import shutil
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor

import torch


class ThreadLoader:
    def __init__(self, ds, batch, threads=8, sampler=None, drop_last=False, ahead=4):
        self.ds, self.batch, self.sampler, self.ahead = ds, batch, sampler, ahead
        self.n = len(sampler) if sampler is not None else len(ds)
        self.drop = drop_last
        self.pool = ThreadPoolExecutor(threads)

    def __len__(self):
        return self.n // self.batch if self.drop else -(-self.n // self.batch)

    def __iter__(self):
        ids = list(self.sampler) if self.sampler is not None else list(range(self.n))
        groups = [ids[i * self.batch:(i + 1) * self.batch] for i in range(len(self))]
        queue, todo = deque(), iter(groups)

        def push():
            g = next(todo, None)
            if g is not None:
                queue.append([self.pool.submit(self.ds.__getitem__, i) for i in g])

        for _ in range(self.ahead):
            push()
        while queue:
            got = [f.result() for f in queue.popleft()]
            push()
            yield torch.utils.data.default_collate(got)


class _Memory(ctypes.Structure):
    _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
        (k, ctypes.c_ulonglong) for k in ("phys", "phys_free", "commit", "commit_free", "virt", "virt_free", "ext")]


def free_gb() -> tuple[float, float]:
    """Free physical memory and free commit, of the whole computer."""
    m = _Memory()
    m.length = ctypes.sizeof(m)
    ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
    return m.phys_free / 2**30, m.commit_free / 2**30


def guard(phys=1.5, commit=0.2, disk=15) -> None:
    """Quit (resume later with --resume) when the computer stays short of memory for 6 seconds.

    Physical memory is what other programs feel. Windows grows its page file by
    itself when commit runs out, so low commit only counts when it is nearly gone
    or the disk has no room left to grow into.
    """

    def watch():
        low = 0
        while True:
            p, c = free_gb()
            d = shutil.disk_usage("C:/").free / 2**30
            low = low + 1 if p < phys or c < commit or (c < 1 and d < disk) else 0
            if low >= 3:
                print(f"STOPPED: only {p:.1f} GB memory, {c:.1f} GB commit and {d:.0f} GB disk free", flush=True)
                os._exit(3)
            time.sleep(2)

    threading.Thread(target=watch, daemon=True).start()


if __name__ == "__main__":
    # Wait until there is room to train next to the other programs, for 20 seconds in a row.
    good = 0
    while good < 5:
        p, c = free_gb()
        good = good + 1 if p > 5 and c > 4.5 else 0
        time.sleep(4)
    print(f"room again: {p:.1f} GB memory, {c:.1f} GB commit", flush=True)
