"""Copy the original page's research records verbatim into the design."""
from pathlib import Path
import re
from textwrap import indent

work = Path(__file__).resolve().parent
root = work.parent
source = (root / "index.html").read_text(encoding="utf-8")
page = (work / "homepage-design.template").read_text(encoding="utf-8")


def piece(start, end, content=source):
    return content[content.index(start):content.index(end, content.index(start)) + len(end)]


def insert(label, markup):
    global page
    marker = "<!-- EXISTING_" + label + " -->"
    pattern = re.compile(r"^( *)" + re.escape(marker), re.M)
    assert len(pattern.findall(page)) == 1
    page = pattern.sub(lambda m: indent(markup.strip(), m[1]), page)


def strip_margin(block, tabs):
    return "\n".join(line.removeprefix("\t" * tabs).rstrip() for line in block.splitlines())


metadata = source[source.index('<base target='):source.index("<!-- Le styles")]
insert("METADATA", "\n".join(line.strip() for line in metadata.splitlines()))
insert("HEAD_SCRIPTS", strip_margin(piece("<script>", "tex-svg.js\"></script>"), 1)
       + "\n" + piece('<link rel="icon"', 'async src="https://gc.zgo.at/count.js"></script>'))
insert("LOGOS", strip_margin(piece('<div class="home-logos"', "</div>"), 8))

papers = strip_margin(piece("<ol reversed>", "</ol>"), 6)
papers = papers.replace("<ol reversed>", '<ol class="archive" reversed>')
papers = papers.replace('[ <span class="abstract-label">+Abstract</span> ]', '<span class="abstract-label">Abstract</span>')
insert("PAPERS", papers)
theses = strip_margin(piece('<ul class="unstyled"', "</ul>"), 6)
insert("THESES", theses.replace('<ul class="unstyled" style="margin-bottom: 0;">', "<ul>"))
video = source[source.index('id="tab2"'):source.index('id="tab3"')]
videos = strip_margin(piece("<ol>", "</ol>", video), 6)
insert("VIDEOS", videos.replace("<ol>", '<ol class="archive">').replace("</b><li>", "<li>"))

team = source[source.index('id="tab4"'):source.index('id="tab6"')]
groups = []
for name, listing in re.findall(r"<p><strong>(.*?)\.</strong></p>\s*(<ul>.*?</ul>)", team, re.S):
    listing = strip_margin(listing, 7)
    listing = re.sub(r" (\([0-9]{4}-(?:now|[0-9]{4})\))", r' <span class="years">\1</span>', listing)
    groups.append('<div class="team-group">\n  <h2>' + name + '</h2>\n' + indent(listing, '  ') + '\n</div>')
assert len(groups) == 3
insert("TEAM", "\n".join(groups))

script = source[source.index("<script>", source.index("bootstrap-typeahead.js")):]
script = strip_margin(piece("<script>", "</script>", script), 1)
script = re.sub(r"\s*button\.querySelector\('\.abstract-label'\).*?;", "", script)
insert("ABSTRACT_SCRIPT", script)
assert "<!-- EXISTING_" not in page
(root / "indexAIdesign.html").write_text(page, encoding="utf-8", newline="\n")
