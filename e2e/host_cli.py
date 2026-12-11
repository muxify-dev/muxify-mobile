"""The Host CLI check: is the Host CLI that the suites use new enough for the app's tests?

    python3 -I e2e/host_cli.py check <build/host-cli folder>   exit 1, with the reason and the build command, when not
    python3 -I e2e/host_cli.py check <build/host-cli folder> --published   also when cli-latest is a newer build

e2e/sandbox.sh, e2e/lib/host-server-sandbox.ts and the verify skill's doctor ask it.

The suites test the app against a real `muxify server` from a build/host-cli folder of the desktop repository. A build
older than the protocol the app's tests are written against fails suites far from the cause: a missing field in the
contract, a missing menu item, a Chat View that never comes. That protocol is the desktop commit that
src/ssh/__fixtures__/host-server.commit pins. So the check asks the desktop repository that holds the build whether the
build's commit contains the pinned commit. It also asks the binary of this machine for its version line, and looks for
its stamp in the Linux binaries: a build that stopped halfway, or `make host-cli-darwin` alone, leaves binaries of two
commits. On a Linux machine, such as the desktop CI job that runs the Host Server contract before it publishes the Host
CLI, the binary of this machine is a Linux one, and the folder needs no Mac binary.

With --published, which e2e/sandbox.sh gives, the build must also not be older than the one on the cli-latest
prerelease. The app installs the Host CLI from there on each Connection (docs/adr/0016), on the sandbox's Host too. Its
install script reads the stub's version, finds a newer build published, downloads it to the sandbox's ~/.local/bin and
answers "updated", and the app starts its Host Server again. The stub stays first on the PATH, so this comes again on
each Connection, in the middle of a suite: a pick in the Choose sheet that comes during the start is lost. When
cli-latest cannot be read, there is nothing to compare, and the check passes.
"""

import pathlib
import platform
import os
import subprocess
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
PIN = ROOT/'src/ssh/__fixtures__/host-server.commit'
# HOST_CLI_BASE in src/topics/host-cli-install.ts, which a dev build takes from EXPO_PUBLIC_MUXIFY_CLI_BASE_URL when set.
PUBLISHED = 'https://github.com/muxify-dev/muxify/releases/download/cli-latest/'


def binary_name():
    """The Host CLI asset that runs on this machine: muxify-darwin-arm64 on a Mac, muxify-linux-x86_64 or
    muxify-linux-aarch64 on Linux, as the desktop's make host-cli names them."""
    return f'muxify-{platform.system().lower()}-{platform.machine()}'


def git(repo, *args):
    return subprocess.run(['git', '-C', str(repo), *args], capture_output=True, text=True)


def problem(folder, pinned, binary_version, published=lambda: None):
    """Why the Host CLI in `folder` is not fit for the suites, or None. `binary_version` gives the version line that a
    binary prints, or None when it cannot run. `published` gives the version line of the cli-latest build, or None."""
    folder = pathlib.Path(folder)
    build = f'(cd {folder.parents[1]} && git pull && make host-cli)'
    binary = folder/binary_name()
    if not binary.is_file():
        return f'no Host CLI at {binary}: build it with (cd ../muxify-shell && make host-cli), or set MUXIFY_HOST_CLI_DIR'
    try:
        line = (folder/'version').read_text().strip()
    except OSError:
        return f'{folder} has no version file: build it again with {build}'
    printed = binary_version(binary)
    if printed != line:
        return f'{binary.name} prints {printed!r}, and {folder}/version says {line!r}: build it again with {build}'
    parts = line.split()
    if len(parts) != 3 or parts[0] != 'muxify':
        return f'the Host CLI says {line!r}, not "muxify <commit> <time>": it is not a make host-cli build; use {build}'
    # The phone installs the Linux binaries on a Linux Host; make host-cli-darwin alone leaves them at an older stamp.
    stamp = f'{parts[1]} {parts[2]}'.encode() + b'\0'
    for linux in sorted(folder.glob('muxify-linux-*')):
        if stamp not in linux.read_bytes():
            return f'{linux.name} is not a build of {line!r}: build every part again with {build}'
    commit = parts[1]
    repo = folder.parents[1]
    if git(repo, 'cat-file', '-e', f'{pinned}^{{commit}}').returncode != 0:
        return (f'the desktop repository {repo} does not have the commit {pinned[:8]} that '
                f'src/ssh/__fixtures__/host-server.commit pins: build the Host CLI with {build}')
    if git(repo, 'cat-file', '-e', f'{commit}^{{commit}}').returncode != 0:
        return (f'the Host CLI says it is a build of {commit!r}, a commit that {repo} does not have: '
                f'it is not a make host-cli build of this repository; use {build}')
    if git(repo, 'merge-base', '--is-ancestor', pinned, commit).returncode != 0:
        return (f'the Host CLI is a build of {commit}, which is older than the desktop commit {pinned[:8]} that the '
                f"app's tests are written against (src/ssh/__fixtures__/host-server.commit): build it with {build}")
    latest = (published() or '').split()
    if len(latest) == 3 and latest[0] == 'muxify' and latest[2].isdigit() and int(latest[2]) > int(parts[2]):
        return (f'the Host CLI {line!r} is older than {" ".join(latest)!r} on cli-latest: the app would install that '
                f'one on each Connection and start its Host Server again in the middle of a suite; build it with {build}')
    return None


def version_of(binary):
    try:
        return subprocess.run([str(binary), '--version'], capture_output=True, text=True, timeout=30).stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return None


def published_version():
    base = os.environ.get('EXPO_PUBLIC_MUXIFY_CLI_BASE_URL') or PUBLISHED
    try:
        with urllib.request.urlopen(base.rstrip('/') + '/version', timeout=10) as answer:
            return answer.read().decode().strip()
    except (OSError, ValueError, UnicodeDecodeError):
        return None


def main(argv):
    if len(argv) not in (3, 4) or argv[1] != 'check' or argv[3:] not in ([], ['--published']):
        print(__doc__.split('\n\n')[1], file=sys.stderr)
        return 2
    found = problem(argv[2], PIN.read_text().strip(), version_of,
                    published_version if argv[3:] else lambda: None)
    if found:
        print(f'host_cli: {found}', file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
