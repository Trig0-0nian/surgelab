#!/bin/sh
# Downloads the Natural Earth 1:10m layers used by build_grid.py (public domain).
mkdir -p "$(dirname "$0")/raw" && cd "$(dirname "$0")/raw" || exit 1
for f in ne_10m_land ne_10m_minor_islands ne_10m_bathymetry_K_200 ne_10m_bathymetry_J_1000; do
  curl -L -o "$f.geojson" "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/$f.geojson"
done
