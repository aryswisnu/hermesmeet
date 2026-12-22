#!/bin/bash
set -eu
cd "$(dirname "$0")"
if [[ ! -x /opt/homebrew/bin/python3 || ! -x /opt/homebrew/bin/whisper-cli ]]; then
 printf 'Requires Apple Silicon Homebrew python3 and whisper-cpp. See README.md.
'
 exit 1
fi
/opt/homebrew/bin/python3 install.py
printf 'Chrome: open chrome://extensions, enable Developer mode, choose Load unpacked, then select the extension folder shown above.
'
