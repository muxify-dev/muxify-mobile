#!/usr/bin/env python3
"""What an Instruments trace (Time Profiler and Hangs) says about the app's main thread.

    python3 -I e2e/lib/trace-summary.py <run>.trace

Prints one line:
    hangs=<n> longestHangMs=<ms> mainBusyMs=<ms> longestMainStreakMs=<ms> jsBusyMs=<ms>
    probeMs=<ms> appHangs=<n> longestAppHangMs=<ms> longestAppStreakMs=<ms>

- hangs, longestHangMs: rows of the `potential-hangs` table, which lists a main-thread hang of 250 ms or more
  (ADR 0041's bar). A trace with none says hangs=0 longestHangMs=0.
- mainBusyMs: the 1 ms Time Profiler samples that the main thread was running in, the time it spent working.
- longestMainStreakMs: the longest run of such samples with no gap over 3 ms, which is the longest time the
  main thread stayed busy without a break, also when it is under the 250 ms bar.
- jsBusyMs: the same samples on the JavaScript thread.
- probeMs: the main thread's samples in the work of the test tool, not the app: XCTest reads the app's
  accessibility tree on the main thread for each snapshot, wait and scroll of agent-device, and that read
  grows with the number of views on screen.
- appHangs, longestAppHangMs: the hangs that the app made, which are those where under half of the main
  thread's samples are the test tool's.
- longestAppStreakMs: longestMainStreakMs without the test tool's samples.
"""
import re
import subprocess
import sys

# Frames of XCTest's read of the accessibility tree, which runs on the app's main thread.
PROBE = re.compile(r"_accessibilityUserTestingSnapshot|XCTElementSnapshot|_iosAccessibilityAttributeValue|"
                   r"automationElements|__XCTPerformOnMainRunLoop")


def export(trace: str, xpath: str) -> str:
    return subprocess.run(
        ["xcrun", "xctrace", "export", "--input", trace, "--xpath", xpath],
        check=True, capture_output=True, text=True,
    ).stdout


def hangs(trace: str) -> list[tuple[float, float]]:
    """Each hang's start and duration, in ms."""
    xml = export(trace, '//table[@schema="potential-hangs" or @schema="hang-risks"]')
    found = []
    for row in re.findall(r"<row>(.*?)</row>", xml, re.S):
        start = re.search(r"<start-time[^>]*>(\d+)</start-time>", row)
        duration = re.search(r"<duration[^>]*>(\d+)</duration>", row)
        if duration:
            found.append((int(start.group(1)) / 1e6 if start else 0.0, int(duration.group(1)) / 1e6))
    return found


def samples(trace: str) -> tuple[list[tuple[float, bool]], int]:
    """The main thread's samples, each with its time in ms and whether it is the test tool's; and the JS count."""
    xml = export(trace, '//table[@schema="time-profile"]')
    threads: dict[str, str] = {}
    frames: dict[str, str] = {}
    backtraces: dict[str, bool] = {}
    main: list[tuple[float, bool]] = []
    js = 0
    for row in re.findall(r"<row>(.*?)</row>", xml, re.S):
        at = re.search(r"<sample-time[^>]*>(\d+)</sample-time>", row)
        thread = re.search(r'<thread (?:id="(\d+)" fmt="([^"]*)"|ref="(\d+)")', row)
        if not at or not thread:
            continue
        if thread.group(1):
            threads[thread.group(1)] = thread.group(2)
        name = threads.get(thread.group(1) or thread.group(3), "")
        for frame_id, frame_name in re.findall(r'<frame id="(\d+)" name="([^"]*)"', row):
            frames[frame_id] = frame_name
        backtrace = re.search(r'<backtrace (?:id="(\d+)"|ref="(\d+)")', row)
        if backtrace and backtrace.group(2):
            probe = backtraces.get(backtrace.group(2), False)
        else:
            names = [frames.get(ref, "") for ref in re.findall(r'<frame ref="(\d+)"', row)]
            names += re.findall(r'<frame id="\d+" name="([^"]*)"', row)
            probe = any(PROBE.search(n) for n in names)
            if backtrace:
                backtraces[backtrace.group(1)] = probe
        if name.startswith("Main Thread"):
            main.append((int(at.group(1)) / 1e6, probe))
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
    app_hangs = []
    for start, duration in found:
        inside = [probe for t, probe in main_samples if start <= t <= start + duration]
        if not inside or sum(inside) * 2 < len(inside):
            app_hangs.append(duration)
    print(
        f"hangs={len(found)} longestHangMs={max((d for _, d in found), default=0):.0f} mainBusyMs={len(main_samples)} "
        f"longestMainStreakMs={longest_streak([t for t, _ in main_samples]):.0f} jsBusyMs={js} "
        f"probeMs={sum(p for _, p in main_samples)} appHangs={len(app_hangs)} "
        f"longestAppHangMs={max(app_hangs, default=0):.0f} "
        f"longestAppStreakMs={longest_streak([t for t, p in main_samples if not p]):.0f}"
    )


if __name__ == "__main__":
    main()
