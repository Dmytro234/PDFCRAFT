from playwright.sync_api import sync_playwright
import os
import sys

fname = sys.argv[1]
theme = sys.argv[2]

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1290, "height": 740})
    path = os.path.abspath(fname)
    page.goto("file:///" + path.replace(os.sep, "/"))
    page.wait_for_timeout(300)
    for slide in ["slide-protect", "slide-hotkeys", "slide-end"]:
        page.evaluate(f"document.getElementById('{slide}').scrollIntoView()")
        page.wait_for_timeout(150)
        el = page.query_selector(f"#{slide}")
        el.screenshot(path=f"scripts/_screens_out/_verify_{theme}_{slide}.png")
    b.close()
print("done", theme)
