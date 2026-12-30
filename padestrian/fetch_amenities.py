"""Download hospitals, pharmacies and libraries from OpenStreetMap."""

from __future__ import annotations

import time
from typing import Any

from padestrian.fetch_groceries import element_center, run_overpass_query
from padestrian.geojson_io import write_feature_collection
from padestrian.gtfs_stops import _in_ottawa_bbox
from padestrian.paths import AMENITIES_PATH

AMENITY_KINDS: tuple[str, ...] = ("hospital", "pharmacy", "library")

_OVERPASS_QUERY = """
[out:json][timeout:180];
(
  nwr["amenity"~"^(hospital|pharmacy|library)$"]["name"]({south},{west},{north},{east});
);
out center tags;
"""


def _is_veterinary(tags: dict[str, Any]) -> bool:
    text = f"{tags.get('name', '')} {tags.get('healthcare:speciality', '')}".lower()
    return "veterinar" in text or "vétérinaire" in text


def _dedupe(features: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """OSM often has both a building and a point for one place: keep one per name within ~110 m."""
    seen: dict[tuple[str, str], list[tuple[float, float]]] = {}
    out = []
    for feature in features:
        lon, lat = feature["geometry"]["coordinates"]
        props = feature["properties"]
        places = seen.setdefault((props["kind"], props["name"].lower()), [])
        if any(abs(lat - y) < 0.001 and abs(lon - x) < 0.0014 for x, y in places):
            continue
        places.append((lon, lat))
        out.append(feature)
    return out


def amenity_features(elements: list[dict[str, Any]]) -> list[dict[str, Any]]:
    features = []
    for element in elements:
        tags = element.get("tags") or {}
        kind = tags.get("amenity")
        center = element_center(element)
        name = str(tags.get("name") or "").strip()
        if kind not in AMENITY_KINDS or not name or center is None:
            continue
        if not _in_ottawa_bbox(*center) or _is_veterinary(tags):
            continue
        osm_id = f"{element['type']}/{element['id']}"
        properties: dict[str, Any] = {"name": name, "kind": kind, "osm_id": osm_id}
        if kind == "hospital":
            properties["emergency"] = tags.get("emergency") == "yes"
        features.append(
            {
                "type": "Feature",
                "id": osm_id,
                "properties": properties,
                "geometry": {"type": "Point", "coordinates": [round(c, 6) for c in center]},
            }
        )
    # Emergency rooms first, so a duplicate without the tag is the one dropped
    features.sort(key=lambda f: (not f["properties"].get("emergency"), f["id"]))
    return _dedupe(features)


def export_amenities_geojson() -> dict[str, int]:
    """Write public/data/amenities.geojson and return the count per kind."""
    features = amenity_features(run_overpass_query(_OVERPASS_QUERY))
    counts = {k: sum(f["properties"]["kind"] == k for f in features) for k in AMENITY_KINDS}
    missing = [k for k, n in counts.items() if n == 0]
    if missing:
        raise RuntimeError(f"Overpass returned no results for: {', '.join(missing)}")
    write_feature_collection(
        AMENITIES_PATH,
        features,
        metadata={
            "generator": "padestrian fetch-amenities",
            "copyright": "OpenStreetMap contributors (ODbL)",
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        },
    )
    return counts
