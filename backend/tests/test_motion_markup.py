"""Markup the motion layer opts into (motion design 2026-11-28, stage 3).

A pending delete (ui/pending.js) hides its row, and static/js/ui/motion-presets.js slides
the neighbours up only inside a container that carries data-motion-flip and holds the
rows directly.
"""
import re
from html.parser import HTMLParser
from pathlib import Path

PARTIALS = Path(__file__).resolve().parents[1] / "app" / "templates" / "settings" / "partials"
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}


class _Tree(HTMLParser):
    """Records each element with data-motion-flip, and each delete row with its parent."""

    def __init__(self):
        super().__init__()
        self.stack = []
        self.flips = []
        self.rows = []

    def handle_starttag(self, tag, attrs):
        node = (tag, dict(attrs))
        if "data-motion-flip" in node[1]:
            self.flips.append(node)
        if "data-rf-delete-key" in node[1]:
            self.rows.append((node, self.stack[-1] if self.stack else None))
        if tag not in VOID:
            self.stack.append(node)

    def handle_endtag(self, tag):
        for at in range(len(self.stack) - 1, -1, -1):
            if self.stack[at][0] == tag:
                del self.stack[at:]
                return


def _parse(name):
    # The template source without its Jinja tags: what is left is the markup's nesting.
    source = (PARTIALS / name).read_text(encoding="utf-8")
    tree = _Tree()
    tree.feed(re.sub(r"\{#.*?#\}|\{%.*?%\}|\{\{.*?\}\}", "", source, flags=re.S))
    tree.close()
    return tree


def test_pending_lists_opt_into_flip():
    expected = {
        "labels_list.html": ("ul", "space-y-2"),
        "filters_list.html": ("ul", "space-y-3"),
        "feeds_list.html": ("tbody", "divide-y divide-border"),
    }
    for name, (tag, classes) in expected.items():
        tree = _parse(name)
        assert len(tree.flips) == 1, f"{name}: one data-motion-flip, got {tree.flips}"
        assert tree.rows, f"{name}: no data-rf-delete-key row"
        for _row, parent in tree.rows:
            assert parent is tree.flips[0], f"{name}: the rows' own parent opts in, not {parent}"
        assert tree.flips[0][0] == tag, name
        assert tree.flips[0][1] == {"class": classes, "data-motion-flip": None}, name
