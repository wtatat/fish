#!/usr/bin/env bash
# Zips the client/ folder for upload to itch.io (index.html at the zip root).
# Usage:  bash package-itch.sh
set -e
cd "$(dirname "$0")/client"
OUT="../fish-io-itch.zip"
rm -f "$OUT"
zip -r "$OUT" . -x ".*"
echo "Created $(cd .. && pwd)/fish-io-itch.zip"
echo "Reminder: set SERVER_URL in client/config.js BEFORE zipping for itch.io."
