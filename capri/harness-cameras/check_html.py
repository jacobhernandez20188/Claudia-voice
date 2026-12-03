#!/usr/bin/env python3
"""harness-cameras/check_html.py — parse the Cameras door HTML and check
tag balance for non-void elements. HTMLParser is lenient, so this checks
the file is well-formed enough to parse and that every opened non-void tag
is closed. Exit 0 on green, 1 on failure. Usage: check_html.py <file>"""
import sys
from html.parser import HTMLParser

VOID = {
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link",
    "meta", "param", "source", "track", "wbr",
}

class Checker(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.errors = []

    def handle_starttag(self, tag, attrs):
        if tag not in VOID:
            self.stack.append((tag, self.getpos()))

    def handle_endtag(self, tag):
        if tag in VOID:
            return
        if not self.stack:
            self.errors.append(f"closing </{tag}> with nothing open at {self.getpos()}")
            return
        if self.stack[-1][0] == tag:
            self.stack.pop()
            return
        # Search for a match deeper in the stack (mismatched nesting).
        names = [t for t, _ in self.stack]
        if tag in names:
            while self.stack and self.stack[-1][0] != tag:
                t, pos = self.stack.pop()
                self.errors.append(f"<{t}> opened at {pos} never closed before </{tag}> at {self.getpos()}")
            self.stack.pop()
        else:
            self.errors.append(f"closing </{tag}> with no matching open tag at {self.getpos()}")

def main():
    path = sys.argv[1]
    with open(path, encoding="utf-8") as f:
        src = f.read()
    c = Checker()
    c.feed(src)
    c.close()
    for tag, pos in c.stack:
        c.errors.append(f"<{tag}> opened at {pos} never closed")
    if c.errors:
        for e in c.errors:
            print("FAIL  html: " + e)
        print(f"\n0 passed, {len(c.errors)} failed")
        return 1
    print("PASS  html parses with balanced tags: " + path)
    print("\n1 passed, 0 failed")
    return 0

if __name__ == "__main__":
    sys.exit(main())
