#!/usr/bin/env python3
"""Copy Rust excerpts from rust/src into the code blocks of the site.

A code block in a page looks like this:

    <pre class="code" data-src="rust/src/delay_line.rs" data-item="pub fn read("><code></code></pre>

`data-item` is the start of the line that opens the item (a function, a
struct, an impl block...). This script finds that item in the source file,
together with the doc comments above it, and writes it between the <code>
tags, so the page always shows exactly what the Rust file says.

    python3 tools/sync_code.py          # update the pages
    python3 tools/sync_code.py --check  # only report; exit 1 if out of date
"""
import html
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BLOCK = re.compile(
    r'(<pre class="code" data-src="([^"]+)" data-item="([^"]+)"><code>)(.*?)(</code></pre>)',
    re.DOTALL,
)


def extract(source: str, item: str) -> str:
    lines = source.splitlines()
    wanted = html.unescape(item)
    matches = [i for i, line in enumerate(lines) if line.strip().startswith(wanted)]
    if not matches:
        raise LookupError(f"no line starts with {wanted!r}")
    if len(matches) > 1:
        raise LookupError(f"{len(matches)} lines start with {wanted!r}; make data-item longer")
    start = matches[0]
    line = lines[start]
    indent = line[: len(line) - len(line.lstrip())]

    first = start
    while first > 0 and lines[first - 1].strip().startswith(("///", "#[")):
        first -= 1

    # An item on one line ends with ';' or '}'. Otherwise it ends at the first
    # line with the same indentation as its first line that only closes
    # brackets, such as '}' or '];'.
    end = start
    if not lines[start].rstrip().endswith((";", "}")):
        closing = re.compile(re.escape(indent) + r"[}\])]+[;,]?$")
        end += 1
        while end < len(lines) and not closing.match(lines[end]):
            end += 1
        if end == len(lines):
            raise LookupError(f"no closing line found for {wanted!r}")
    return "\n".join(l[len(indent):] for l in lines[first : end + 1])


def main() -> int:
    check_only = "--check" in sys.argv
    stale = 0
    for page in sorted((ROOT / "docs").glob("*.html")):
        text = page.read_text()

        def fill(match: re.Match) -> str:
            try:
                source = (ROOT / match.group(2)).read_text()
                code = extract(source, match.group(3))
            except (LookupError, OSError) as error:
                sys.exit(f"{page.name}: {match.group(2)}: {error}")
            return match.group(1) + html.escape(code, quote=False) + match.group(5)

        updated = BLOCK.sub(fill, text)
        blocks = len(BLOCK.findall(text))
        if blocks != text.count("data-item="):
            sys.exit(f"{page.name}: a code block with data-item is not written the way this script expects")
        if updated != text:
            stale += 1
            if not check_only:
                page.write_text(updated)
        state = "up to date" if updated == text else ("OUT OF DATE" if check_only else "updated")
        print(f"{page.name}: {blocks} code blocks, {state}")
    return 1 if (check_only and stale) else 0


if __name__ == "__main__":
    sys.exit(main())
