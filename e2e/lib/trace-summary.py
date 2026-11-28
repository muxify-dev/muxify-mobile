#!/usr/bin/env python3
"""What an Instruments trace (Time Profiler and Hangs) says about the app's main thread.

    python3 -I e2e/lib/trace-summary.py <run>.trace

Prints one line:
    hangs=<n> longestHangMs=<ms> mainBusyMs=<ms> longestMainStreakMs=<ms> jsBusyMs=<ms>

- hangs, longestHangMs: rows of the `potential-hangs` table, which lists a main-thread hang of 250 ms or more
  (ADR 0041's bar). A trace with none says hangs=0 longestHangMs=0.
- mainBusyMs: the 1 ms Time Profiler samples that the main thread was running in, the time it spent working.
- longestMainStreakMs: the longest run of such samples with no gap over 3 ms, which is the longest time the
  main thread stayed busy without a break, also when it is under the 250 ms bar.
- jsBusyMs: the same samples on the JavaScript thread.
"""
import re
import subprocess
import sys


def export(trace: str, xpath: str) -> str:
    return subprocess.run(
        ["xcrun", "xctrace", "export", "--input", trace, "--xpath", xpath],
        check=True, capture_output=True, text=True,
    ).stdout


def hangs(trace: str) -> list[float]:
    xml = export(trace, '//table[@schema="potential-hangs" or @schema="hang-risks"]')
    return [int(ns) / 1e6 for ns in re.findall(r"<duration[^>]*>(\d+)</duration>", xml)]


def samples(trace: str) -> tuple[list[float], int]:
    xml = export(trace, '//table[@schema="time-sample"]')
    names: dict[str, str] = {}
    main: list[float] = []
    js = 0
    for row in re.findall(r"<row>(.*?)</row>", xml, re.S):
        at = re.search(r"<sample-time[^>]*>(\d+)</sample-time>", row)
        thread = re.search(r'<thread (?:id="(\d+)" fmt="([^"]*)"|ref="(\d+)")', row)
        if not at or not thread:
            continue
        if thread.group(1):
            names[thread.group(1)] = thread.group(2)
        name = names.get(thread.group(1) or thread.group(3), "")
        if name.startswith("Main Thread"):
            main.append(int(at.group(1)) / 1e6)
        elif "JavaScript" in name:
            js += 1
    return main, js


def longest_streak(times: list[float]) -> float:
    best, start, previous = 0.0, None, None
    for t in times:
        if previous is None or t - previous > 3:
            start = t
        best = max(best, t - start)
        previous = t
    return best


def main() -> None:
    trace = sys.argv[1]
    found = hangs(trace)
    main_samples, js = samples(trace)
    print(
        f"hangs={len(found)} longestHangMs={max(found, default=0):.0f} mainBusyMs={len(main_samples)} "
        f"longestMainStreakMs={longest_streak(main_samples):.0f} jsBusyMs={js}"
    )


if __name__ == "__main__":
    main()
