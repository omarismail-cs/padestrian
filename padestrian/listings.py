"""Rental listings — validate JSON and export GeoJSON for the map."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from padestrian.geojson_io import write_feature_collection
from padestrian.gtfs_stops import OTTAWA_BBOX, _in_ottawa_bbox as _in_bbox
from padestrian.config import listings_backend
from padestrian.paths import LISTINGS_GEOJSON_PATH, LISTINGS_JSON_PATH

REQUIRED_FIELDS = ("id", "address", "lat", "lon", "rent_cad", "bedrooms")


class ListingValidationError(Exception):
    """Raised when listings.json fails validation."""


def _load_catalog(path: Path = LISTINGS_JSON_PATH) -> dict[str, Any]:
    if not path.is_file():
        raise ListingValidationError(f"Missing {path}")
    with path.open(encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, dict):
        raise ListingValidationError("Root must be a JSON object")
    listings = data.get("listings")
    if not isinstance(listings, list):
        raise ListingValidationError("Expected a 'listings' array")
    return data


def load_catalog(path: Path = LISTINGS_JSON_PATH) -> dict[str, Any]:
    """Load listings catalog (JSON file or Supabase)."""
    if listings_backend() == "supabase":
        from padestrian.db import fetch_catalog_dict

        return fetch_catalog_dict()
    return _load_catalog(path)


def save_catalog(data: dict[str, Any], path: Path = LISTINGS_JSON_PATH) -> None:
    """Write listings catalog (JSON file or Supabase upsert)."""
    if listings_backend() == "supabase":
        from padestrian.db import save_catalog_to_db

        save_catalog_to_db(data)
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")


def validate_listing(row: dict[str, Any], index: int) -> list[str]:
    errors: list[str] = []
    prefix = f"listings[{index}]"

    for field in REQUIRED_FIELDS:
        if field not in row or row[field] is None or row[field] == "":
            errors.append(f"{prefix}: missing '{field}'")

    listing_id = row.get("id")
    if listing_id is not None and not isinstance(listing_id, str):
        errors.append(f"{prefix}: id must be a string")

    try:
        lat = float(row["lat"])
        lon = float(row["lon"])
    except (KeyError, TypeError, ValueError):
        errors.append(f"{prefix}: lat/lon must be numbers")
        return errors

    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        errors.append(f"{prefix}: lat/lon out of range")
    elif not _in_bbox(lon, lat):
        errors.append(f"{prefix}: coordinates outside Ottawa bbox {OTTAWA_BBOX}")

    try:
        rent = float(row["rent_cad"])
        if rent <= 0:
            errors.append(f"{prefix}: rent_cad must be positive")
    except (KeyError, TypeError, ValueError):
        errors.append(f"{prefix}: rent_cad must be a number")

    try:
        beds = int(row["bedrooms"])
        if beds < 0 or beds > 10:
            errors.append(f"{prefix}: bedrooms must be 0–10")
    except (KeyError, TypeError, ValueError):
        errors.append(f"{prefix}: bedrooms must be an integer")

    baths = row.get("bathrooms")
    if baths is not None:
        try:
            b = float(baths)
            if b <= 0 or b > 10:
                errors.append(f"{prefix}: bathrooms out of range")
        except (TypeError, ValueError):
            errors.append(f"{prefix}: bathrooms must be a number")

    return errors


def validate_catalog(path: Path = LISTINGS_JSON_PATH) -> tuple[dict[str, Any], list[str]]:
    if listings_backend() == "supabase":
        from padestrian.db import fetch_catalog_dict

        data = fetch_catalog_dict()
    else:
        data = _load_catalog(path)
    listings = data["listings"]
    errors: list[str] = []
    seen_ids: set[str] = set()

    for i, row in enumerate(listings):
        if not isinstance(row, dict):
            errors.append(f"listings[{i}]: must be an object")
            continue
        errors.extend(validate_listing(row, i))
        lid = row.get("id")
        if isinstance(lid, str):
            if lid in seen_ids:
                errors.append(f"listings[{i}]: duplicate id '{lid}'")
            seen_ids.add(lid)

    return data, errors


def listing_to_feature(row: dict[str, Any]) -> dict[str, Any]:
    props = {
        "id": row["id"],
        "title": row.get("title") or row["address"],
        "address": row["address"],
        "rent_cad": int(row["rent_cad"]) if float(row["rent_cad"]).is_integer() else float(row["rent_cad"]),
        "bedrooms": int(row["bedrooms"]),
        "neighborhood": row.get("neighborhood") or "",
        "source": row.get("source") or "kijiji",
    }
    if row.get("bathrooms") is not None:
        props["bathrooms"] = float(row["bathrooms"])
    if row.get("url"):
        props["url"] = row["url"]
    if row.get("near_grocery") is not None:
        props["near_grocery"] = bool(row["near_grocery"])
    if row.get("near_transit") is not None:
        props["near_transit"] = bool(row["near_transit"])
    if row.get("eligible") is not None:
        props["eligible"] = bool(row["eligible"])
    if row.get("walk_minutes") is not None:
        props["walk_minutes"] = float(row["walk_minutes"])
    if row.get("transit_via"):
        props["transit_via"] = row["transit_via"]
    if row.get("nearest_stop_m") is not None:
        props["nearest_stop_m"] = int(row["nearest_stop_m"])

    lon, lat = float(row["lon"]), float(row["lat"])
    return {
        "type": "Feature",
        "id": row["id"],
        "properties": props,
        "geometry": {"type": "Point", "coordinates": [lon, lat]},
    }


def export_listings_geojson(
    path: Path = LISTINGS_JSON_PATH,
    output: Path = LISTINGS_GEOJSON_PATH,
) -> dict[str, int]:
    data, errors = validate_catalog(path)
    if errors:
        raise ListingValidationError("\n".join(errors))

    features = [listing_to_feature(row) for row in data["listings"]]
    write_feature_collection(
        output,
        features,
        metadata={
            "city": data.get("city", "Ottawa, ON"),
            "source": data.get("source", "kijiji"),
            "listingCount": len(features),
        },
    )
    rents = [f["properties"]["rent_cad"] for f in features]
    return {
        "count": len(features),
        "rent_min": int(min(rents)),
        "rent_max": int(max(rents)),
    }


def listings_to_features(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Convert catalog rows to GeoJSON Point features."""
    return [listing_to_feature(row) for row in rows]
