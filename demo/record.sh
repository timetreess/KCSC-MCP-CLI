#!/usr/bin/env bash
# Re-record demo/kcsc-demo.gif from demo/demo.sh.
#   pip install asciinema pyte pillow
#   KCSC_API_KEY=... demo/record.sh        # live KCSC responses (key is never printed)
#   demo/record.sh                         # no key: replays demo/snapshot/ and says so on screen
set -euo pipefail
cd "$(dirname "$0")/.."

CAST="$(mktemp --suffix=.cast)"
trap 'rm -f -- "$CAST"' EXIT

asciinema rec --overwrite -q -i 1.5 --cols 110 --rows 34 -c "bash demo/demo.sh" "$CAST"
python3 demo/render_gif.py "$CAST" demo/kcsc-demo.gif "$@"
