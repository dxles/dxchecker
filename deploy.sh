#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
git pull --ff-only
npm install --omit=dev
pm2 reload ecosystem.config.cjs --update-env
echo "Deployed $(git rev-parse --short HEAD) at $(date)"
