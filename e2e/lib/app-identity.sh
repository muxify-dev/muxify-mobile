# The public key of the Identity that the app's Dev Host logs in with, so the
# sandbox's sshd lets the app in on a Mac with no ~/.ssh/authorized_keys.
#
# "Add dev Host" saves the private key of EXPO_PUBLIC_DEV_SSH_KEY in
# .env.local. A worktree has no .env.local of its own, so this reads the one in
# this checkout or, failing that, in the main checkout. It prints the public
# key, or nothing when neither file has the key. The private key goes to a
# file of mode 600 that is deleted before this returns, and is never printed.
app_identity_pub() {
  local repo common env tmp
  repo=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel 2>/dev/null) || return 0
  common=$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)
  for env in "$repo/.env.local" "$(dirname "$common")/.env.local"; do
    [ -f "$env" ] && grep -q '^EXPO_PUBLIC_DEV_SSH_KEY=' "$env" || continue
    tmp=$(mktemp) || return 0
    chmod 600 "$tmp"
    python3 -c '
import sys
for line in open(sys.argv[1]):
    if line.startswith("EXPO_PUBLIC_DEV_SSH_KEY="):
        print(line.split("=", 1)[1].strip().strip("\"").replace("\\n", "\n"), end="")
        break
' "$env" >"$tmp"
    ssh-keygen -y -f "$tmp" 2>/dev/null
    rm -f "$tmp"
    return 0
  done
}
