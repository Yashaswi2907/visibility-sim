"""Blob storage for large simulation outputs: local filesystem or Amazon S3."""
from __future__ import annotations

import shutil
from pathlib import Path

from .base import NotFound


def _safe_key(key: str) -> str:
    if key.startswith("/") or ".." in key.split("/"):
        raise ValueError("invalid blob key")
    return key


class LocalBlobStore:
    backend_name = "local-filesystem"

    def __init__(self, root: Path):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)

    def ping(self) -> bool:
        return self.root.is_dir()

    def _p(self, key: str) -> Path:
        return self.root / _safe_key(key)

    def put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> None:
        p = self._p(key)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix(p.suffix + ".tmp")
        tmp.write_bytes(data)
        tmp.replace(p)

    def get_bytes(self, key: str) -> bytes:
        p = self._p(key)
        if not p.is_file():
            raise NotFound(key)
        return p.read_bytes()

    def exists(self, key: str) -> bool:
        return self._p(key).is_file()

    def delete_prefix(self, prefix: str) -> int:
        p = self._p(prefix.rstrip("/"))
        if p.is_dir():
            n = sum(1 for _ in p.rglob("*") if _.is_file())
            shutil.rmtree(p)
            return n
        return 0

    def usage_bytes(self) -> int | None:
        return sum(f.stat().st_size for f in self.root.rglob("*") if f.is_file())

    def list_keys(self, prefix: str) -> list[str]:
        base = self._p(prefix.rstrip("/"))
        if not base.is_dir():
            return []
        return sorted(str(f.relative_to(self.root)).replace("\\", "/") for f in base.rglob("*")
                      if f.is_file() and not f.name.endswith(".tmp"))


class S3BlobStore:
    backend_name = "amazon-s3"

    def __init__(self, bucket: str, region: str | None = None):
        import boto3  # imported lazily: local mode must not require boto3

        self.bucket = bucket
        self.s3 = boto3.client("s3", region_name=region)

    def ping(self) -> bool:
        self.s3.head_bucket(Bucket=self.bucket)
        return True

    def put_bytes(self, key: str, data: bytes, content_type: str = "application/octet-stream") -> None:
        self.s3.put_object(Bucket=self.bucket, Key=_safe_key(key), Body=data, ContentType=content_type,
                           ServerSideEncryption="AES256")

    def get_bytes(self, key: str) -> bytes:
        try:
            return self.s3.get_object(Bucket=self.bucket, Key=_safe_key(key))["Body"].read()
        except self.s3.exceptions.NoSuchKey as e:
            raise NotFound(key) from e

    def exists(self, key: str) -> bool:
        try:
            self.s3.head_object(Bucket=self.bucket, Key=_safe_key(key))
            return True
        except Exception:  # noqa: BLE001 - head_object raises ClientError(404)
            return False

    def delete_prefix(self, prefix: str) -> int:
        n = 0
        for page in self.s3.get_paginator("list_objects_v2").paginate(Bucket=self.bucket, Prefix=_safe_key(prefix)):
            objs = [{"Key": o["Key"]} for o in page.get("Contents", [])]
            if objs:
                self.s3.delete_objects(Bucket=self.bucket, Delete={"Objects": objs})
                n += len(objs)
        return n

    def list_keys(self, prefix: str) -> list[str]:
        keys: list[str] = []
        for page in self.s3.get_paginator("list_objects_v2").paginate(Bucket=self.bucket, Prefix=_safe_key(prefix)):
            keys += [o["Key"] for o in page.get("Contents", [])]
        return sorted(keys)

    def usage_bytes(self) -> int | None:
        total = 0
        for page in self.s3.get_paginator("list_objects_v2").paginate(Bucket=self.bucket):
            total += sum(o["Size"] for o in page.get("Contents", []))
        return total
