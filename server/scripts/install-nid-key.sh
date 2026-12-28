#!/usr/bin/env bash
# Put this PC's NID key (~/.muqsit-nid-key) into the LIVE API's .env. Run on this
# PC, by the owner, once, before the release that uses it:
#   bash server/scripts/install-nid-key.sh <user>@<vps>
#
# It adds one line and changes no other. A key already there is never replaced: the
# copies made with it would open no more. The key travels on stdin, never on a
# command line, and is not printed. The API reads it at its next start.
set -euo pipefail
target="${1:?usage: install-nid-key.sh <user>@<vps>}"
key_file="${NID_KEY_FILE:-$HOME/.muqsit-nid-key}"
[[ -s "$key_file" ]] || { echo "No key: $key_file" >&2; exit 1; }

ssh "$target" "ENV_FILE='${ENV_FILE:-/root/muqsit/server/.env}' bash -c '
  set -euo pipefail
  read -r key
  [ -f \"\$ENV_FILE\" ] || { echo \"STOPPED: no \$ENV_FILE\" >&2; exit 1; }
  old=\$(sed -n \"s/^NID_KEY=//p\" \"\$ENV_FILE\" | tail -1 | tr -d \"\\042\")
  if [ -n \"\$old\" ]; then
    [ \"\$old\" = \"\$key\" ] && { echo \"OK: the key is already there\"; exit 0; }
    echo \"STOPPED: another NID_KEY is there; nothing was changed\" >&2; exit 1
  fi
  [ -z \"\$(tail -c1 \"\$ENV_FILE\")\" ] || echo >> \"\$ENV_FILE\"
  echo \"NID_KEY=\$key\" >> \"\$ENV_FILE\"
  echo \"OK: the key was added\"
'" < "$key_file"
