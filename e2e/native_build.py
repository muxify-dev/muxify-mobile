"""The native build check: is the Debug app on a simulator built from the native code of this checkout?

    python3 -I e2e/native_build.py check <udid>     exit 1, with the build command, when it is not (e2e/run.sh asks)
    python3 -I e2e/native_build.py record <udid>    after a build: the app on <udid> is this checkout's
                                                    (scripts/build-app.sh runs it)

The Debug app loads its JavaScript from Metro, so a JavaScript change needs no new build. A native change does:
modules/, patches/, app.json, a dependency. A run on an app built before that change tests old native code, and its
suites fail in ways that point at the wrong place. The Expo fingerprint is a hash of exactly that native input;
fingerprint.config.js adds the Go source of modules/tailnet, which the build turns into a framework.

A record keeps, for each simulator, the fingerprint the app was built from and a hash of the app as it was installed.
The check fails when there is no record, when the fingerprint of this checkout is different, or when the installed
app is different: another checkout installed its own build over it.

The records are in ~/.local/state/muxify-mobile/native-builds.json, or MUXIFY_NATIVE_BUILDS. They are per Mac, not
per checkout, because a simulator is shared by every checkout.
"""

import hashlib
import json
import os
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
APP = 'dev.muxify.app'
BUILD = 'scripts/ios-sim run iphone -- bash scripts/build-app.sh'
RECORDS = pathlib.Path(os.environ.get('MUXIFY_NATIVE_BUILDS')
                       or pathlib.Path.home()/'.local/state/muxify-mobile/native-builds.json')
FINGERPRINT = ('require("expo/fingerprint").createFingerprintAsync(".", {platforms: ["ios"]})'
               '.then(f => console.log(f.hash))')


def fingerprint(root=ROOT):
    return subprocess.run(['node', '-e', FINGERPRINT], cwd=root, check=True, capture_output=True,
                          text=True).stdout.strip()


def installed_app(udid):
    found = subprocess.run(['xcrun', 'simctl', 'get_app_container', udid, APP, 'app'], capture_output=True, text=True)
    return pathlib.Path(found.stdout.strip()) if found.returncode == 0 else None


def app_hash(app):
    """Every file of the .app, by its path in the bundle. The install copies the bundle as is, so a second install of
    the same build gives the same hash, and a build from other native code changes the binary."""
    digest = hashlib.sha256()
    for path in sorted(p for p in app.rglob('*') if p.is_file() and not p.is_symlink()):
        digest.update(str(path.relative_to(app)).encode() + b'\0')
        digest.update(hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def load(records):
    try:
        return json.loads(records.read_text())
    except (OSError, ValueError):
        return {}


def record(records, udid, fingerprint, app):
    builds = load(records)
    builds[udid] = {'fingerprint': fingerprint, 'app': app_hash(app)}
    records.parent.mkdir(parents=True, exist_ok=True)
    records.write_text(json.dumps(builds, indent=2, sort_keys=True) + '\n')


def problem(records, udid, fingerprint, app):
    """Why the app on udid is not a build of this checkout's native code, or None when it is."""
    if app is None:
        return 'no %s on the simulator %s' % (APP, udid)
    build = load(records).get(udid)
    if build is None:
        return 'no record of the build of the app on the simulator %s' % udid
    if build['fingerprint'] != fingerprint:
        return 'the app on the simulator %s is a build of other native code (fingerprint %s, this checkout %s)' % (
            udid, build['fingerprint'][:12], fingerprint[:12])
    if build['app'] != app_hash(app):
        return 'the app on the simulator %s is not the build that was recorded: another checkout installed its own' % udid
    return None


def main(argv):
    if len(argv) != 2 or argv[0] not in ('check', 'record'):
        sys.exit(__doc__)
    command, udid = argv
    app = installed_app(udid)
    if command == 'record':
        if app is None:
            sys.exit('native_build.py: no %s on the simulator %s to record' % (APP, udid))
        record(RECORDS, udid, fingerprint(), app)
        return 0
    found = problem(RECORDS, udid, fingerprint(), app)
    if found:
        print('native_build.py: %s. Build and install it: %s' % (found, BUILD))
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
