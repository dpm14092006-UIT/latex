#!/usr/bin/env bash
# Installs XeLaTeX on a GitHub Linux runner. apt has stalled there for longer
# than the job limit, so a stuck attempt is stopped and started again.
# Arguments are extra packages.
set -u
limit=${XELATEX_ATTEMPT_LIMIT:-4m}
options='-o Acquire::Retries=3 -o Acquire::http::Timeout=30 -o DPkg::Lock::Timeout=60'
packages="texlive-xetex texlive-latex-recommended texlive-fonts-recommended fonts-lmodern $*"

for attempt in 1 2 3; do
  # timeout runs as root so it can stop apt and everything apt started.
  if sudo timeout --kill-after=30s "$limit" sh -c "apt-get $options update && apt-get $options install -y --no-install-recommends $packages"; then
    exit 0
  fi
  echo "XeLaTeX chưa cài xong (lần $attempt)."
  # A stopped install can leave packages half configured.
  sudo timeout "$limit" dpkg --configure -a || true
done
exit 1
