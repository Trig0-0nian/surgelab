"""
Builds a SurgeLab model grid for one coast -> js/data/grid-<region>.js

Real data (Natural Earth, public domain, 1:10m):
  * land and minor islands  -> land/sea mask and coastline
  * bathymetry contours 200 m and 1000 m -> continental shelf break and deep water
Modelled (documented in docs/SCIENCE.md):
  * depth between the coast and the 200 m contour: convex shelf profile
        h = 2 + 198 * (d0 / (d0 + d200)) ** 1.5      (d0: distance to coast, d200: distance to 200 m contour)
  * land height from distance to the coast, with flatter rules on deltas and marshes
  * Bay of Bengal only: Sundarbans mangrove extent, polder embankment ring, Meghna channel depth

Run:  python3 tools/build_grid.py bengal|gulf|sofala|leyte
"""
import json, math, os, sys
from collections import deque
import numpy as np
from shapely.geometry import shape, Point, box, Polygon
from shapely.ops import unary_union, transform
from shapely.prepared import prep
import warnings; warnings.filterwarnings('ignore')

HERE = os.path.dirname(os.path.abspath(__file__))
RAW = os.path.join(HERE, "raw")
SHELF_P = float(os.environ.get("SHELF_P", "1.5"))
H_COAST = float(os.environ.get("H_COAST", "2"))
ESTUARY_H = float(os.environ.get("ESTUARY_H", "8"))


def box_has(lon, lat, b):
    return b[0] <= lon <= b[1] and b[2] <= lat <= b[3]


# ---------------------------------------------------------------------------------------------
# Coasts. Land height rules: (lon_min, lon_max, lat_min, lat_max, base m, rise m per km inland).
# The first rule that contains a cell wins; "land" is the default for everything else.
# ---------------------------------------------------------------------------------------------
REGIONS = {
    "bengal": {
        "lon0": 89.5, "lat0": 20.5, "bbox": (85.6, 93.4, 17.5, 23.6), "dx": 5000.0,
        "bc": {"west": "open", "east": "open", "south": "open", "north": "wall"},
        # Sundarbans mangroves: approximate outline built from published extents
        # (whole forest 21 31'N-22 30'N, 88 10'E-89 51'E; Bangladesh part 21 30'-22 30'N, 89 00'-89 55'E;
        #  Indian national park 21 43'-21 55'N, 88 42'-89 04'E). Agricultural Sagar Island is left out.
        "mangrove": [(88.55, 21.50), (89.95, 21.62), (89.95, 22.05), (89.78, 22.33), (89.50, 22.42),
                     (89.20, 22.38), (89.00, 22.22), (88.78, 22.16), (88.55, 22.08)],
        "low": [(87.8, 91.55, 21.0, 90.0, 1.0, 0.02)],   # Ganges-Brahmaputra-Meghna delta
        "land": (2.0, 0.15),                           # Odisha, Chattogram hills, Arakan
        # Meghna estuary: the 5 km grid cannot resolve its deep tidal channels (Shahbazpur,
        # Hatiya, Sandwip channels), so estuary water is kept at least ESTUARY_H deep.
        "channels": [(90.35, 91.55, 21.9, 23.3, ESTUARY_H)],
        # coastal embankment ring (polders): Bangladesh land next to the sea, outside the Sundarbans
        "embank": (89.0, 92.1, -90.0, 22.95),
        "places": [
            ("Chattogram", 22.33, 91.81), ("Kutubdia", 21.82, 91.86), ("Cox's Bazar", 21.43, 92.00),
            ("Sandwip", 22.49, 91.43), ("Hatiya", 22.30, 91.10), ("Bhola", 22.69, 90.65),
            ("Patuakhali", 22.36, 90.33), ("Kuakata", 21.82, 90.12), ("Barguna", 22.15, 90.12),
            ("Hiron Point", 21.78, 89.47), ("Dublar Char", 21.72, 89.58), ("Sagar Island", 21.65, 88.07),
            ("Paradip", 20.27, 86.67), ("Sittwe", 20.15, 92.90),
        ],
    },
    "gulf": {
        "lon0": -91.8, "lat0": 28.7, "bbox": (-96.4, -87.2, 26.4, 31.0), "dx": 5000.0,
        "bc": {"west": "open", "east": "open", "south": "open", "north": "wall"},
        "low": [(-93.95, -88.9, 28.8, 30.12, 0.5, 0.02)],   # Louisiana marsh and the Mississippi delta
        "land": (1.5, 0.15),                                 # Texas, Mississippi and Alabama coastal plain
        "places": [
            ("Freeport", 28.95, -95.36), ("Galveston", 29.30, -94.79), ("Bolivar Peninsula", 29.47, -94.55),
            ("Sabine Pass", 29.73, -93.87), ("Cameron", 29.80, -93.33), ("Grand Isle", 29.24, -90.00),
            ("Buras", 29.36, -89.53), ("Waveland", 30.29, -89.38), ("Pass Christian", 30.31, -89.25),
            ("Gulfport", 30.36, -89.09), ("Biloxi", 30.39, -88.89), ("Pascagoula", 30.35, -88.55),
            ("Dauphin Island", 30.25, -88.11),
        ],
    },
    "sofala": {
        "lon0": 36.4, "lat0": -19.6, "bbox": (33.9, 39.0, -22.6, -16.6), "dx": 5000.0,
        "bc": {"west": "wall", "east": "open", "south": "open", "north": "wall"},
        # Land is set above the high-water line, because Beira's spring tides reach about 3 m above mean sea level.
        "low": [(34.0, 35.7, -20.7, -19.2, 3.0, 0.04),      # Beira, Buzi and Pungwe lowlands
                (35.4, 36.9, -19.1, -17.9, 3.0, 0.03)],     # Zambezi delta
        "land": (3.5, 0.12),
        "places": [
            ("Beira", -19.84, 34.84), ("Nova Sofala", -20.15, 34.75), ("Savane", -19.65, 35.15),
            ("Machanga", -20.97, 35.02), ("Vilankulo", -22.00, 35.32), ("Chinde", -18.58, 36.47),
            ("Quelimane", -17.88, 36.89), ("Pebane", -17.27, 38.15),
        ],
    },
    "leyte": {
        "lon0": 125.25, "lat0": 11.1, "bbox": (124.35, 126.15, 10.15, 12.05), "dx": 2500.0,
        "bc": {"west": "wall", "east": "open", "south": "open", "north": "wall"},
        "low": [(124.94, 125.12, 10.85, 11.30, 1.5, 0.08)],  # Tacloban, Palo and Tanauan coastal plain
        "land": (2.5, 0.30),                                  # Leyte and Samar hills
        "places": [
            ("Tacloban", 11.244, 125.004), ("Basey", 11.282, 125.068), ("Palo", 11.158, 125.010),
            ("Tanauan", 11.110, 125.020), ("Tolosa", 11.062, 125.036), ("Dulag", 10.955, 125.032),
            ("Abuyog", 10.746, 125.011), ("Marabut", 11.107, 125.214), ("Guiuan", 11.034, 125.724),
            ("Hernani", 11.325, 125.620), ("Ormoc", 11.006, 124.607),
        ],
    },
}

REGION = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("GRID_REGION", "bengal")
C = REGIONS[REGION]
OUT = os.environ.get("GRID_OUT", os.path.join(HERE, "..", "js", "data", f"grid-{REGION}.js"))

LON0, LAT0 = C["lon0"], C["lat0"]
LON_MIN, LON_MAX, LAT_MIN, LAT_MAX = C["bbox"]
DX = C["dx"]
R = 6371000.0
KX = R * math.cos(math.radians(LAT0)) * math.pi / 180
KY = R * math.pi / 180


def proj(lon, lat):
    return (np.asarray(lon) - LON0) * KX, (np.asarray(lat) - LAT0) * KY


def unproj(x, y):
    return x / KX + LON0, y / KY + LAT0


BBOX = box(LON_MIN - 1, LAT_MIN - 1, LON_MAX + 1, LAT_MAX + 1)


def load(name):
    with open(os.path.join(RAW, name + ".geojson")) as f:
        gj = json.load(f)
    geoms = []
    for ft in gj["features"]:
        g = shape(ft["geometry"])
        if not g.is_valid:
            g = g.buffer(0)
        if g.intersects(BBOX):
            geoms.append(g.intersection(BBOX))
    return unary_union(geoms)


print(f"[{REGION}] loading Natural Earth ...")
land = unary_union([load("ne_10m_land"), load("ne_10m_minor_islands")])
d200 = load("ne_10m_bathymetry_K_200")
d1000 = load("ne_10m_bathymetry_J_1000")

to_xy = lambda g: transform(lambda lo, la, z=None: proj(lo, la), g)
land_xy, d200_xy, d1000_xy = to_xy(land), to_xy(d200), to_xy(d1000)
land_p, d200_p, d1000_p = prep(land_xy), prep(d200_xy), prep(d1000_xy)
land_bd, d200_bd, d1000_bd = land_xy.boundary, d200_xy.boundary, d1000_xy.boundary

x0, y0 = proj(LON_MIN, LAT_MIN)
x1, y1 = proj(LON_MAX, LAT_MAX)
x0, y0 = float(x0), float(y0)
nx = int((x1 - x0) // DX)
ny = int((y1 - y0) // DX)
print("grid", nx, "x", ny, "=", nx * ny, "cells")

mang_xy = prep(to_xy(Polygon(C["mangrove"]))) if C.get("mangrove") else None

b = np.zeros((ny, nx))
man = np.zeros((ny, nx), dtype=np.uint8)   # 0 sea, 1 low land, 2 mangrove, 3 higher land
for j in range(ny):
    for i in range(nx):
        x = x0 + (i + 0.5) * DX
        y = y0 + (j + 0.5) * DX
        p = Point(x, y)
        lon, lat = unproj(x, y)
        if land_p.contains(p):
            dc = land_bd.distance(p) / 1000.0  # km to coast
            rule = next((r for r in C.get("low", []) if box_has(lon, lat, r)), None)
            if mang_xy is not None and mang_xy.contains(p):
                b[j, i] = 1.0
                man[j, i] = 2
            elif rule:
                b[j, i] = rule[4] + rule[5] * dc
                man[j, i] = 1
            else:
                b[j, i] = C["land"][0] + C["land"][1] * dc
                man[j, i] = 3
        else:
            d0 = land_bd.distance(p) / 1000.0
            if d1000_p.contains(p):
                h = 1000 + min(1000, d1000_bd.distance(p) / 1000.0 * 20)
            elif d200_p.contains(p):
                h = 200 + min(800, d200_bd.distance(p) / 1000.0 * 10)
            else:
                dd = d200_bd.distance(p) / 1000.0
                h = H_COAST + (200 - H_COAST) * (d0 / (d0 + dd)) ** SHELF_P
                for ch in C.get("channels", []):
                    if box_has(lon, lat, ch):
                        h = max(h, ch[4])
            b[j, i] = -h
            man[j, i] = 0
    if j % 20 == 0:
        print("row", j)

# Water cells not connected to the open sea (lakes, enclosed ponds at this resolution) become low land
open_edges = [e for e, v in C["bc"].items() if v == "open"]
seen = np.zeros((ny, nx), dtype=bool)
q = deque()
for e in open_edges:
    cells = {"south": [(0, i) for i in range(nx)], "north": [(ny - 1, i) for i in range(nx)],
             "west": [(j, 0) for j in range(ny)], "east": [(j, nx - 1) for j in range(ny)]}[e]
    for j0, i0 in cells:
        if man[j0, i0] == 0 and not seen[j0, i0]:
            seen[j0, i0] = True
            q.append((j0, i0))
while q:
    j0, i0 = q.popleft()
    for jj, ii in ((j0 + 1, i0), (j0 - 1, i0), (j0, i0 + 1), (j0, i0 - 1)):
        if 0 <= jj < ny and 0 <= ii < nx and not seen[jj, ii] and man[jj, ii] == 0:
            seen[jj, ii] = True; q.append((jj, ii))
iso = (man == 0) & ~seen
b[iso] = 1.0 if REGION == "bengal" else C["low"][0][4] if C.get("low") else C["land"][0]
man[iso] = 1
print("isolated water cells turned to land:", int(iso.sum()))

# Embankment ring: low land next to the sea inside the embankment box
emb = np.zeros((ny, nx), dtype=np.uint8)
if C.get("embank"):
    eb = C["embank"]
    for j in range(ny):
        for i in range(nx):
            if man[j, i] != 1:
                continue
            lon, lat = unproj(x0 + (i + 0.5) * DX, y0 + (j + 0.5) * DX)
            if not box_has(lon, lat, eb):
                continue
            nb = [(j, i - 1), (j, i + 1), (j - 1, i), (j + 1, i)]
            if any(0 <= jj < ny and 0 <= ii < nx and man[jj, ii] == 0 for jj, ii in nb):
                emb[j, i] = 1

# Places (tide-gauge style: nearest sea cell to the town)
places = []
for en, lat, lon in C["places"]:
    px, py = proj(lon, lat)
    best, bd = None, 1e18
    for j in range(ny):
        for i in range(nx):
            if man[j, i] != 0:
                continue
            cx, cy = x0 + (i + 0.5) * DX, y0 + (j + 0.5) * DX
            d = (cx - px) ** 2 + (cy - py) ** 2
            if d < bd:
                bd, best = d, (i, j)
    places.append({"en": en, "lat": lat, "lon": lon, "i": best[0], "j": best[1], "km": round(math.sqrt(bd) / 1000, 1)})

# Coastline for drawing, in grid units
coast = []
simp = land_xy.simplify(DX * 0.3)
geoms = list(simp.geoms) if hasattr(simp, "geoms") else [simp]
dom = box(x0, y0, x0 + nx * DX, y0 + ny * DX)
for g in geoms:
    g = g.intersection(dom)
    if g.is_empty:
        continue
    parts = list(g.geoms) if hasattr(g, "geoms") else [g]
    for pg in parts:
        if pg.geom_type != "Polygon" or pg.area < (3 * DX) ** 2:
            continue
        ring = [[round((x - x0) / DX, 2), round((y - y0) / DX, 2)] for x, y in pg.exterior.coords]
        coast.append(ring)

data = {
    "id": REGION, "nx": nx, "ny": ny, "dx": DX, "lon0": LON0, "lat0": LAT0, "x0": x0, "y0": y0, "kx": KX, "ky": KY,
    "bc": C["bc"],
    "b": [round(float(v), 2) for v in b.ravel()],
    "cls": [int(v) for v in man.ravel()],
    "emb": [int(v) for v in emb.ravel()],
    "places": places,
    "coast": coast,
    "source": "Natural Earth 1:10m land, minor islands and bathymetry (public domain); modelled shelf profile and land heights",
}
with open(OUT, "w") as f:
    f.write("/* Generated by tools/build_grid.py. Do not edit. */\n(function (g) {\n  var d = ")
    json.dump(data, f, separators=(",", ":"))
    f.write(";\n  (g.SL_GRIDS = g.SL_GRIDS || {})[d.id] = d;\n  if (typeof module !== 'undefined') module.exports = d;\n})(typeof self !== 'undefined' ? self : globalThis);\n")
print("wrote", OUT, os.path.getsize(OUT) // 1024, "KB")
print("land cells", int((man > 0).sum()), "mangrove", int((man == 2).sum()), "embankment", int(emb.sum()))
for p in places:
    print(p)

# quick look
if os.environ.get("PREVIEW"):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(1, 2, figsize=(14, 6))
    im = ax[0].imshow(np.where(man == 0, np.minimum(-b, 400), np.nan), origin="lower", cmap="Blues")
    plt.colorbar(im, ax=ax[0], label="depth m (capped 400)")
    ax[0].contour(np.minimum(-b, 400), levels=[10, 20, 50, 100, 200], colors="k", linewidths=0.4, origin="lower")
    ax[1].imshow(np.where(man > 0, b, np.nan), origin="lower", cmap="YlOrBr", vmin=0, vmax=15)
    ax[1].imshow(np.where(emb == 1, 1, np.nan), origin="lower", cmap="autumn", alpha=0.9)
    for p in places:
        ax[1].plot(p["i"], p["j"], "k.", ms=4)
        ax[1].annotate(p["en"], (p["i"], p["j"]), fontsize=6)
    plt.savefig(os.environ["PREVIEW"], dpi=80, bbox_inches="tight")
    print("preview saved")
