class AppError(Exception):
    """An error the user is meant to read. `audit` is written even though the transaction rolls back."""

    def __init__(self, status: int, code: str, message_fa: str, detail=None, audit: tuple | None = None):
        super().__init__(message_fa)
        self.status, self.code, self.message_fa, self.detail, self.audit = status, code, message_fa, detail, audit


def not_found(what: str = "رکورد") -> AppError:
    return AppError(404, "NOT_FOUND", f"{what} پیدا نشد")


def rule(message: str, detail=None) -> AppError:
    return AppError(422, "RULE", message, detail)


def forbidden(message: str, code: str = "FORBIDDEN", detail=None) -> AppError:
    return AppError(403, code, message, detail)


CONSTRAINTS = {
    "two_box_types": "نوع بسته فقط «فرآوری» یا «پیوندی» است",
    "four_eyes": "تأییدکننده باید کسی غیر از درخواست‌کننده باشد",
    "sensitive_needs_basis": "برای ویژگی حساس، مبنای قانونی لازم است",
    "accepted_effect_is_documented": "اثر پذیرفته‌شده باید ذی‌نفع، دورهٔ مبنا، مرز اثر و گواه داشته باشد",
    "needs_observation": "وضعیت پذیرفته‌شده باید دست‌کم به یک مشاهده ارجاع دهد",
    "documents_on_flow": "رسید و حواله فقط برای ورودی و خروجی ثبت می‌شود",
    "known_has_value": "مقدار معلوم باید عدد یا متن داشته باشد و مقدار نامعلوم باید خالی باشد",
    "environment_has_event": "مشاهدهٔ محیطی باید به یک رویداد وصل باشد",
    "depreciation_has_environment": "مشاهدهٔ استهلاک باید به یک مشاهدهٔ محیطی وصل باشد",
    "uuid_is_v4": "شناسه باید UUIDv4 باشد",
    "relation_has_other_side": "طرف دوم رابطه، نقش یا شرکت را مشخص کنید",
    "relation_needs_object": "برای این نوع رابطه، طرف دوم لازم است",
    "relation_to_self": "یک موجودیت با خودش رابطه نمی‌گیرد",
    "bom_needs_quantity": "برای جزء BOM، مقدار و واحد لازم است",
    "authority_needs_actions": "برای اختیار، دست‌کم یک اقدام مشخص کنید",
    "run_times_in_order": "پایان اجرا باید پس از آغاز آن باشد و هر دو ثبت شوند",
    "done_run_has_end": "برای اجرای پایان‌یافته، زمان آغاز و پایان لازم است",
    "running_run_has_start": "برای اجرای در جریان، زمان آغاز لازم است",
    "one_measured_thing": "دقیقاً یکی از «قابلیت» یا «ویژگی» را انتخاب کنید",
    "observation_has_subject": "موضوع مشاهده مشخص نیست",
    "merge_needs_target": "آورده‌ای را که با آن ادغام می‌شود انتخاب کنید",
    "valid_order": "پایان اعتبار باید پس از آغاز آن باشد",
}


def from_database(exc) -> AppError:
    """Translate a driver error; anything unrecognised is a server fault and must not leak."""
    orig = exc.orig
    state, diag = getattr(orig, "sqlstate", None), getattr(orig, "diag", None)
    message = getattr(diag, "message_primary", None) or ""
    if state == "FV409":
        return AppError(409, "CONFLICT", message)
    if state == "FV422":
        return AppError(422, "RULE", message)
    if state == "FV403":
        return forbidden(message)
    if state == "23505":
        return AppError(409, "CONFLICT", "این رکورد در این میان تغییر کرده یا تکراری است")
    if state in ("40P01", "40001", "55P03"):
        return AppError(409, "RETRY", "همزمانی با کاربر دیگر؛ دوباره تلاش کنید")
    if state == "23514":
        name = diag.constraint_name or ""
        return AppError(422, "RULE", CONSTRAINTS.get(name, "داده با قواعد سامانه نمی‌خواند"), {"constraint": name})
    if state == "23502":
        return AppError(422, "RULE", f"«{diag.column_name}» خالی است")
    if state == "42501":
        return forbidden("به دادهٔ این شرکت یا این سطح محرمانگی دسترسی ندارید")
    if state and state.startswith("22"):
        return AppError(422, "RULE", "قالب یا اندازهٔ مقدار درست نیست")
    return AppError(500, "SERVER", "خطای سامانه")
