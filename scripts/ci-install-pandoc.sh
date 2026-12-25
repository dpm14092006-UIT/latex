#!/usr/bin/env bash
# Installs the Pandoc version the installers carry on a GitHub Linux runner.
set -euo pipefail
package="${RUNNER_TEMP:-/tmp}/pandoc.deb"
curl -fsSL --retry 3 --max-time 180 -o "$package" https://github.com/jgm/pandoc/releases/download/3.11/pandoc-3.11-1-amd64.deb
echo "89d4c9d97818c62a97157f0072844e4602c6cee795bf84abd1aee7273abcda99  $package" | sha256sum -c
sudo dpkg -i "$package"
