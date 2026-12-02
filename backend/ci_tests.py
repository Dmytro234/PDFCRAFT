"""CI smoke tests: import checks + threat_scanner unit tests."""
import sys

print("--- Import check ---")
import app  # noqa: F401
print("app OK")
import converter  # noqa: F401
print("converter OK")
import threat_scanner  # noqa: F401
print("threat_scanner OK")
import pdf_enhance  # noqa: F401
print("pdf_enhance OK")
import pdf_autoname  # noqa: F401
print("pdf_autoname OK")

print("--- Threat scanner unit tests ---")
from threat_scanner import scan_html, scan_svg, scan_markdown

results = []


def check(name, condition):
    results.append((name, condition))
    print(f"  {'OK' if condition else 'FAIL'} {name}")


r = scan_html('<h1>Hello world</h1>')
check('clean HTML passes', r.clean)

r = scan_html('<html><script>alert(1)</script></html>')
check('script tag detected', not r.clean and any(t.code == 'script_tag' for t in r.threats))

r = scan_html('<img onerror="evil()" src=x>')
check('event handler detected', not r.clean)

r = scan_html('<a href="javascript:void(0)">x</a>')
check('javascript: URL detected', not r.clean)

r = scan_svg('<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg/>')
check('SVG XXE detected', not r.clean)

r = scan_markdown('[click](javascript:alert(1))')
check('markdown js link detected', not r.clean)

failed = [n for n, ok in results if not ok]
print(f"\n{len(results) - len(failed)}/{len(results)} passed")
if failed:
    print("FAILED:", failed)
    sys.exit(1)

sys.exit(0)
