#!/bin/bash
set -euo pipefail

# Install gnuplot if not already available
if ! command -v gnuplot >/dev/null 2>&1; then
  sudo apt-get update && sudo apt-get install -y gnuplot
fi

# Remove existing results file before running analysis
rm -f results.md

npm --prefix analyze ci
npm --prefix analyze run analyze
