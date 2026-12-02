import re, json, io, os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
HERE = os.path.dirname(os.path.abspath(__file__))

HTML = open(os.path.join(ROOT, "frontend", "public", "instruction", "index.html"), encoding="utf-8").read()

COLORS = {
    "merge": "34D399", "split": "F87171", "pages": "38BDF8", "compress": "FB923C",
    "converter": "2DD4BF", "eml2pdf": "38BDF8", "pagenums": "FBBF24", "edit": "F472B6",
    "search": "818CF8", "renameid": "A78BFA", "attach": "38BDF8", "enhance": "C4B5FD",
    "classify": "67E8F9", "protect": "FCD34D", "history": "CBD5E1", "shared": "FDBA74",
    "hotkeys": "4ADE80",
}

def strip_tags(s):
    s = re.sub(r'<[^>]+>', '', s)
    s = s.replace('&laquo;', '«').replace('&raquo;', '»').replace('&#39;', "'")
    s = s.replace('&amp;', '&').replace('&nbsp;', ' ')
    return re.sub(r'\s+', ' ', s).strip()

tools = []
for m in re.finditer(r'<section class="tool-section" id="tool-([a-z0-9]+)">(.*?)</section>', HTML, re.S):
    key, body = m.group(1), m.group(2)
    num_m = re.search(r'<div class="tool-num"[^>]*>(\d+)</div>', body)
    num = num_m.group(1) if num_m else None
    title_m = re.search(r'<h2>(.*?)</h2>', body, re.S)
    title = strip_tags(title_m.group(1)) if title_m else key
    lead_m = re.search(r'<p class="lead">(.*?)</p>', body, re.S)
    lead = strip_tags(lead_m.group(1)) if lead_m else ""
    steps = []
    for li in re.finditer(r'<li><span class="step-num"[^>]*>(\d+)</span>\s*<div><div class="step-title">(.*?)</div><div class="step-desc">(.*?)</div></div></li>', body, re.S):
        steps.append({"n": li.group(1), "title": strip_tags(li.group(2)), "desc": strip_tags(li.group(3))})
    group_titles = re.findall(r'<h3 class="btn-group-title"[^>]*>(.*?)</h3>', body, re.S)
    group_titles = [strip_tags(g) for g in group_titles]
    tools.append({
        "key": key, "num": num, "title": title, "lead": lead,
        "color": COLORS.get(key, "4ADE80"), "steps": steps, "groups": group_titles,
    })

# Overview stats
stats = []
for m in re.finditer(r'<div class="stat[^"]*">\s*<div class="stat-num">(.*?)</div>\s*<div class="stat-label">(.*?)</div>\s*<div class="stat-desc">(.*?)</div>', HTML, re.S):
    stats.append({"num": strip_tags(m.group(1)), "label": strip_tags(m.group(2)), "desc": strip_tags(m.group(3))})

# Hotkeys cards
hk_section_m = re.search(r'<section class="tool-section" id="tool-hotkeys">(.*?)</section>', HTML, re.S)
hk_cards = []
if hk_section_m:
    for card_m in re.finditer(r'<div class="hk-card">\s*<h3>(.*?)</h3>(.*?)</div>\s*(?=<div class="hk-card">|</div>\s*</section>|</div>\s*$)', hk_section_m.group(1), re.S):
        title = strip_tags(card_m.group(1))
        rows = []
        for row_m in re.finditer(r'<span class="hk-keys">(.*?)</span><span class="hk-desc">(.*?)</span>', card_m.group(2), re.S):
            keys = ' '.join(strip_tags(k) for k in re.findall(r'<kbd[^>]*>(.*?)</kbd>', row_m.group(1)))
            rows.append({"keys": keys, "desc": strip_tags(row_m.group(2))})
        hk_cards.append({"title": title, "items": rows})

with io.open(os.path.join(HERE, "content.json"), "w", encoding="utf-8") as f:
    json.dump({"tools": tools, "stats": stats, "hotkeys": hk_cards}, f, ensure_ascii=False, indent=2)

summary = [f'{t["num"]} {t["key"]} steps={len(t["steps"])} groups={len(t["groups"])}' for t in tools]
with io.open(os.path.join(HERE, "summary.txt"), "w", encoding="utf-8") as f:
    f.write("\n".join(summary) + f"\n\nstats: {len(stats)}\nhotkeys cards: {len(hk_cards)}")
