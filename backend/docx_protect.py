"""
Word (.docx) Password Protection — encrypt/decrypt via msoffcrypto-tool.
"""

import io

try:
    import msoffcrypto
    _MSOFFCRYPTO_OK = True
except ImportError:
    _MSOFFCRYPTO_OK = False

MAX_INPUT = 200 * 1024 * 1024  # 200 MB


def validate_protect_input(docx_bytes):
    if not _MSOFFCRYPTO_OK:
        return False, 'msoffcrypto-tool не встановлено. Запустіть: pip install msoffcrypto-tool'
    if len(docx_bytes) > MAX_INPUT:
        return False, 'Файл занадто великий для шифрування (макс. 200 МБ)'
    try:
        office = msoffcrypto.OfficeFile(io.BytesIO(docx_bytes))
        if office.is_encrypted():
            return False, 'Документ вже захищено паролем. Спочатку зніміть захист.'
    except Exception:
        return False, 'Файл не є коректним DOCX'
    return True, None


def validate_unprotect_input(docx_bytes):
    if not _MSOFFCRYPTO_OK:
        return False, 'msoffcrypto-tool не встановлено. Запустіть: pip install msoffcrypto-tool'
    if len(docx_bytes) > MAX_INPUT:
        return False, 'Файл занадто великий для обробки (макс. 200 МБ)'
    try:
        office = msoffcrypto.OfficeFile(io.BytesIO(docx_bytes))
        if not office.is_encrypted():
            return False, 'Документ не захищено паролем — знімати нічого.'
    except Exception:
        return False, 'Файл не є коректним DOCX'
    return True, None


def protect_docx(docx_bytes, password):
    """Encrypt a DOCX with the given password (MS-OFFCRYPTO / AES)."""
    office = msoffcrypto.OfficeFile(io.BytesIO(docx_bytes))
    out = io.BytesIO()
    office.encrypt(password, out)
    return out.getvalue()


def unprotect_docx(docx_bytes, password):
    """
    Decrypt a password-protected DOCX and return the plain bytes.
    Raises msoffcrypto.exceptions.InvalidKeyError if the password is wrong.
    """
    office = msoffcrypto.OfficeFile(io.BytesIO(docx_bytes))
    office.load_key(password=password)
    out = io.BytesIO()
    office.decrypt(out)
    return out.getvalue()
