#!/usr/bin/env bash
# ⚕️ One full, encrypted copy of the patients' files on the VPS. READS ONLY there.
#
#   bash server/scripts/backup-uploads.sh <user>@<vps>
#
# The other half of backup-db.js, with the same key. Nothing is written on this
# PC unencrypted: the check at the end opens the copy in memory, and compares
# every file's SHA-256 with the one taken on the VPS.
set -euo pipefail
umask 077

host=${1:?Give the VPS as user@address}
from=${UPLOADS_PARENT:-muqsit/server} # relative to that user's home
root=$(cd "$(dirname "$0")/../.." && pwd)
dir=${BACKUP_DIR:-$root/backups}
key=${BACKUP_KEY_FILE:-$HOME/.muqsit-backup-key}

[ -s "$key" ] || { echo "No key at $key: run backup-db.js first" >&2; exit 1; }
mkdir -p "$dir"
ignored=0; git -C "$dir" check-ignore -q "$dir/x.gpg" 2>/dev/null || ignored=$?
[ "$ignored" -ne 1 ] || { echo "git does not ignore $dir: no backup is written there" >&2; exit 1; }

file="$dir/uploads-$(date -u +%Y-%m-%d-%H-%M-%SZ).tar.gpg"
tmp=$(mktemp -d /tmp/muqsit-up.XXXXXX)
# One connection for both commands, so that the password is asked for once.
remote() { ssh -o ControlMaster=auto -o ControlPath="$tmp/s" -o ControlPersist=60 "$host" "$1"; }
trap 'ssh -o ControlPath="$tmp/s" -O exit "$host" 2>/dev/null || true; rm -rf "$tmp" "$file.partial"' EXIT
gpg_() { gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$key" "$@"; }

echo "Reading the list of files on the VPS..."
remote "set -e; cd '$from'; find uploads -type f -exec sha256sum {} +" > "$tmp/list"
[ -s "$tmp/list" ] || { echo "No files found in $from/uploads" >&2; exit 1; }
echo "Copying $(wc -l < "$tmp/list" | tr -d ' ') files..."
remote "cd '$from' && tar -cf - uploads" |
  gpg_ --symmetric --cipher-algo AES256 --compress-algo none -o "$file.partial"

echo "Checking the copy..."
gpg_ -d "$file.partial" | python3 -I -c '
import hashlib, sys, tarfile
want = {}
for line in open(sys.argv[1], encoding="utf-8", errors="surrogateescape"):
    digest, name = line.rstrip("\n").split(None, 1)
    want[name.lstrip("*")] = digest
got = {}
with tarfile.open(fileobj=sys.stdin.buffer, mode="r|", errors="surrogateescape") as t:
    for m in t:
        if m.isfile():
            h = hashlib.sha256()
            f = t.extractfile(m)
            while chunk := f.read(1 << 20):
                h.update(chunk)
            got[m.name] = h.hexdigest()
        elif m.islnk():
            got[m.name] = got.get(m.linkname)
bad = [n for n in want if got.get(n) != want[n]]
if bad:
    sys.exit(f"NOT A GOOD COPY: {len(bad)} of {len(want)} files are missing or different")
print(f"OK: all {len(want)} files are in the backup and match the VPS.")
' "$tmp/list"
mv "$file.partial" "$file"
echo "$file"
du -h "$file" | cut -f1
