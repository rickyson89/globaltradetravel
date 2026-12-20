#!/usr/bin/env bash
# Copies the site photos from the old WordPress uploads into public/images,
# so the new site no longer depends on WordPress. Run BEFORE pointing the domain at Cloudflare.
set -euo pipefail
cd "$(dirname "$0")/../public/images"
BASE="https://globaltradetravel.com/wp-content/uploads/2026/11"
for f in Global-Trade-Travel-Logo-1.png Canton-Fair-Entrance-in-Motion.png Tech-Demo-at-the-Drone-Expo.png \
         Trade-Show-Material-Selection-Showcase.png Factory-Tour-and-Production-Line-Briefing.png \
         Global-Trade-Fair-Power-Solutions.png Textile-Professionals-Exploring-Vibrant-Fabrics-at-Expo.png \
         Canton-Fair-Autumn-Expo-Hall.png Canton-Fair-Autumn-Expo-Hall-1.png; do
  if [ ! -s "$f" ]; then curl -fsSL "$BASE/$f" -o "$f" && echo "saved $f" || echo "MISSING $f"; fi
done
