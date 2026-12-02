"""
PDF Password Protection — encrypt with AES-256 via pikepdf.
"""

import io

try:
    import pikepdf
    _PIKEPDF_OK = True
except ImportError:
    _PIKEPDF_OK = False

MAX_INPUT = 200 * 1024 * 1024  # 200 MB


def validate_protect_input(pdf_bytes):
    if not _PIKEPDF_OK:
        return False, 'pikepdf не встановлено. Запустіть: pip install pikepdf'
    if len(pdf_bytes) > MAX_INPUT:
        return False, 'Файл занадто великий для шифрування (макс. 200 МБ)'
    try:
        pikepdf.open(io.BytesIO(pdf_bytes))
    except pikepdf.PasswordError:
        return False, 'PDF вже захищено паролем. Спочатку зніміть захист.'
    except Exception:
        return False, 'Файл не є коректним PDF'
    return True, None


def validate_unprotect_input(pdf_bytes):
    if not _PIKEPDF_OK:
        return False, 'pikepdf не встановлено. Запустіть: pip install pikepdf'
    if len(pdf_bytes) > MAX_INPUT:
        return False, 'Файл занадто великий для обробки (макс. 200 МБ)'
    try:
        pikepdf.open(io.BytesIO(pdf_bytes))
        return False, 'PDF не захищено паролем — знімати нічого.'
    except pikepdf.PasswordError:
        return True, None
    except Exception:
        return False, 'Файл не є коректним PDF'


def protect_pdf(pdf_bytes, user_password, owner_password=None,
                allow_print=True, allow_copy=False, allow_modify=False):
    """
    Encrypt PDF with AES-256 (R=6).
    user_password  — password to open the document
    owner_password — full-access password (defaults to user_password)
    """
    if not owner_password:
        owner_password = user_password

    pdf = pikepdf.open(io.BytesIO(pdf_bytes))

    # Field names match pikepdf's current Permissions namedtuple (pikepdf>=9) —
    # older kwargs like print_document/extract_content/modify_document were
    # renamed and raised TypeError, which the generic error handler silently
    # swallowed into "Помилка захисту PDF" with no detail for the user.
    permissions = pikepdf.Permissions(
        print_lowres=allow_print,
        print_highres=allow_print,
        extract=allow_copy,
        modify_annotation=allow_modify,
        modify_assembly=allow_modify,
        modify_form=allow_modify,
        modify_other=allow_modify,
    )

    encryption = pikepdf.Encryption(
        user=user_password,
        owner=owner_password,
        R=6,        # AES-256
        allow=permissions,
    )

    buf = io.BytesIO()
    pdf.save(buf, encryption=encryption)
    return buf.getvalue()


def unprotect_pdf(pdf_bytes, password):
    """
    Decrypt a password-protected PDF and return the plain (unencrypted) bytes.
    Raises pikepdf.PasswordError if the password is wrong.
    """
    pdf = pikepdf.open(io.BytesIO(pdf_bytes), password=password)
    buf = io.BytesIO()
    pdf.save(buf)  # no encryption= → saved without protection
    return buf.getvalue()
