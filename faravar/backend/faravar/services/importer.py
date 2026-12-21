"""CSV/JSON import. All rows or none; running the same file twice changes nothing the second time.

A live ERP/MES connector implements `SourceAdapter` and reuses `run_import`.
"""
import csv
import io
import json
from collections.abc import Iterable
from decimal import Decimal, InvalidOperation
from typing import Protocol
from uuid import UUID

from .. import repo
from ..db import Ctx
from ..errors import AppError, from_database, rule
from ..text import match_key

COLUMNS = {
    "items": (("item_code", "name"), ("tax_code",)),
    "bom": (("parent_code", "child_code", "quantity", "unit"), ()),
    "stations": (("name", "box_type", "actions"), ("opc_name", "capacity", "unit")),
}
MAX_ROWS = 5000


class SourceAdapter(Protocol):
    kind: str

    def rows(self) -> Iterable[dict[str, str]]: ...


def parse(raw: bytes, file_name: str) -> list[dict]:
    try:
        content = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise rule("فایل باید با کدگذاری UTF-8 ذخیره شده باشد") from None
    if file_name.lower().endswith(".json"):
        try:
            rows = json.loads(content)
        except ValueError:
            raise rule("فایل JSON درست نیست") from None
        if not isinstance(rows, list) or not all(isinstance(r, dict) for r in rows):
            raise rule("فایل JSON باید فهرستی از ردیف‌ها باشد")
    else:
        rows = list(csv.DictReader(io.StringIO(content)))
    return [{str(k).strip(): "" if v is None else str(v).strip() for k, v in r.items() if k is not None} for r in rows]


def _item(ctx: Ctx, code: str) -> UUID:
    found = ctx.all("SELECT find_by_identifier('item_code', :c) AS id", c=match_key(code))
    if len(found) != 1:
        raise rule(f"کد کالای «{code}» {'یافت نشد' if not found else 'به چند موجودیت تعلق دارد'}")
    return found[0]["id"]


def _number(text: str, name: str) -> Decimal:
    try:
        n = Decimal(match_key(text).replace("٫", ".").replace("٬", "").replace(",", ""))
    except InvalidOperation:
        raise rule(f"«{name}» عدد نیست") from None
    if not n.is_finite() or n <= 0:
        raise rule(f"«{name}» باید بزرگ‌تر از صفر باشد")
    return n


def _items(ctx: Ctx, r: dict, company: UUID) -> bool:
    code = match_key(r["item_code"])
    if ctx.all("SELECT 1 FROM find_by_identifier('item_code', :c)", c=code):
        return False
    e = repo.insert_first(ctx, "entity", {"ontological_kind": "capital", "display_name": r["name"], "name_normalized": match_key(r["name"])})
    repo.insert_first(ctx, "attribute_claim", {"entity_id": e["id"], "attribute_key": "item_code", "value": code, "company_id": company})
    if r.get("tax_code"):
        c = ctx.one("SELECT id FROM v_taxonomy_concept WHERE code = :c", c=match_key(r["tax_code"]).upper())
        if not c:
            raise rule(f"طبقهٔ «{r['tax_code']}» وجود ندارد")
        repo.insert_first(ctx, "classification_link", {"entity_id": e["id"], "concept_id": c["id"]})
    return True


def _bom(ctx: Ctx, r: dict, company: UUID) -> bool:
    parent, child, qty = _item(ctx, r["parent_code"]), _item(ctx, r["child_code"]), _number(r["quantity"], "quantity")
    old = ctx.one("""SELECT * FROM v_relation WHERE relation_type = 'bom_component' AND subject_entity_id = :c AND object_entity_id = :p
        AND company_id = :co AND valid_to IS NULL""", c=child, p=parent, co=company)
    if old and old["quantity"] == qty and old["unit"] == r["unit"]:
        return False
    if old:  # a changed quantity succeeds the old one from now on
        repo.insert_version(ctx, "relation", old["id"], old["version"],
                            {"quantity": qty, "unit": r["unit"], "valid_from": ctx.scalar("SELECT clock_timestamp()")})
    else:
        repo.insert_first(ctx, "relation", {"relation_type": "bom_component", "subject_entity_id": child, "object_entity_id": parent,
                                            "quantity": qty, "unit": r["unit"], "company_id": company})
    return True


def _stations(ctx: Ctx, r: dict, company: UUID) -> bool:
    def find(name: str, level: str):
        return next((d for d in ctx.all("SELECT * FROM v_process_def WHERE level = :l AND company_id = :c", l=level, c=company)
                     if match_key(d["name"]) == match_key(name)), None)

    box = {"فراوری": "processing", "فرآوری": "processing", "پیوندی": "link"}.get(match_key(r["box_type"]), r["box_type"].lower())
    if box not in ("processing", "link"):
        raise rule("box_type باید processing یا link باشد")
    try:
        actions = sorted({int(a) for a in match_key(r["actions"]).replace("،", ",").replace("-", ",").split(",") if a})
    except ValueError:
        raise rule("actions باید شمارهٔ کنش‌ها باشد، مانند 4,5") from None
    if find(r["name"], "station"):
        return False
    opc = None
    if r.get("opc_name"):
        opc = find(r["opc_name"], "opc")
        if not opc:
            raise rule(f"OPC با نام «{r['opc_name']}» در این شرکت تعریف نشده است")
    e = repo.insert_first(ctx, "entity", {"ontological_kind": "process", "display_name": r["name"], "name_normalized": match_key(r["name"])})
    repo.insert_first(ctx, "process_def", {
        "process_entity_id": e["id"], "level": "station", "box_type": box, "fundamental_actions": actions, "name": r["name"],
        "nominal_capacity": _number(r["capacity"], "capacity") if r.get("capacity") else None, "unit": r.get("unit") or None, "company_id": company})
    if opc:
        repo.insert_first(ctx, "relation", {"relation_type": "part_of", "subject_entity_id": e["id"],
                                            "object_entity_id": opc["process_entity_id"], "company_id": company})
    return True


HANDLERS = {"items": _items, "bom": _bom, "stations": _stations}


def run_import(ctx: Ctx, kind: str, rows: list[dict], company: UUID, dry_run: bool) -> dict:
    from sqlalchemy.exc import DBAPIError

    required, _ = COLUMNS[kind]
    if not rows:
        raise rule("فایل ردیفی ندارد")
    if len(rows) > MAX_ROWS:
        raise rule(f"هر بار حداکثر {MAX_ROWS} ردیف")
    if missing := [c for c in required if c not in rows[0]]:
        raise rule("ستون‌های لازم در فایل نیست", {"missing": missing})
    created, skipped, errors = 0, 0, []
    whole = ctx.conn.begin_nested()
    for n, r in enumerate(rows, start=2):  # line 1 of a CSV is the header
        step = ctx.conn.begin_nested()
        try:
            if empty := [c for c in required if not r.get(c)]:
                raise rule(f"خالی است: {', '.join(empty)}")
            if HANDLERS[kind](ctx, r, company):
                created += 1
            else:
                skipped += 1
            step.commit()
        except (AppError, DBAPIError) as e:
            step.rollback()
            e = from_database(e) if isinstance(e, DBAPIError) else e
            errors.append({"line": n, "message": e.message_fa})
    if errors:
        whole.rollback()
        raise rule("هیچ ردیفی ثبت نشد؛ خطاها را درست کنید و دوباره بفرستید", {"errors": errors[:100], "error_count": len(errors)})
    whole.rollback() if dry_run else whole.commit()
    return {"created": created, "skipped": skipped, "dry_run": dry_run}
