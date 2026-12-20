"""Saved places (Home, Work, ...) for the route finder. Private to each user; stored like trips
(one small JSON document per user in the blob store: local files or S3)."""
from __future__ import annotations

import json
import uuid

from fastapi import APIRouter, Depends, HTTPException

from ..schemas.api import PlaceIn, PlacePatch
from ..services.context import AppContext
from ..storage.base import now_iso
from .deps import ctx_dep, current_user

router = APIRouter(prefix="/api/places", tags=["places"])
MAX_PLACES = 50


def _key(uid: str) -> str:
    return f"users/{uid}/places.json"


def _load(ctx: AppContext, uid: str) -> list[dict]:
    k = _key(uid)
    return json.loads(ctx.blobs.get_bytes(k)) if ctx.blobs.exists(k) else []


def _save(ctx: AppContext, uid: str, items: list[dict]) -> None:
    ctx.blobs.put_bytes(_key(uid), json.dumps(items).encode(), "application/json")


@router.get("")
def list_places(user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    return {"items": _load(ctx, user["id"])}


@router.post("", status_code=201)
def create_place(body: PlaceIn, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    items = _load(ctx, user["id"])
    if len(items) >= MAX_PLACES:
        raise HTTPException(409, f"you can save up to {MAX_PLACES} places")
    if any(p["label"].lower() == body.label.strip().lower() for p in items):
        raise HTTPException(409, f"you already have a place called '{body.label.strip()}'")
    now = now_iso()
    place = {"id": f"plc_{uuid.uuid4().hex[:12]}", "label": body.label.strip(), "name": body.name.strip(),
             "lat": round(body.lat, 6), "lon": round(body.lon, 6), "created_at": now, "updated_at": now}
    items.append(place)
    _save(ctx, user["id"], items)
    return place


@router.patch("/{place_id}")
def update_place(place_id: str, body: PlacePatch, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    items = _load(ctx, user["id"])
    place = next((p for p in items if p["id"] == place_id), None)
    if place is None:
        raise HTTPException(404, "place not found")
    changes = body.model_dump(exclude_none=True)
    if (changes.get("lat") is None) != (changes.get("lon") is None):
        raise HTTPException(422, "lat and lon must be changed together")
    if "label" in changes and any(p["id"] != place_id and p["label"].lower() == changes["label"].strip().lower() for p in items):
        raise HTTPException(409, f"you already have a place called '{changes['label'].strip()}'")
    for k, v in changes.items():
        place[k] = round(v, 6) if k in ("lat", "lon") else v.strip()
    place["updated_at"] = now_iso()
    _save(ctx, user["id"], items)
    return place


@router.delete("/{place_id}", status_code=204)
def delete_place(place_id: str, user: dict = Depends(current_user), ctx: AppContext = Depends(ctx_dep)):
    items = _load(ctx, user["id"])
    keep = [p for p in items if p["id"] != place_id]
    if len(keep) == len(items):
        raise HTTPException(404, "place not found")
    _save(ctx, user["id"], keep)
