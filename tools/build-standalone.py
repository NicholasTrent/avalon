#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把整个应用打包成单个 HTML 文件，方便 AirDrop / 微信传到手机，或丢到任意静态托管。

用法:
    python3 tools/build-standalone.py
输出:
    dist/avalon-standalone.html
"""

import base64
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist")


def read(name):
    with open(os.path.join(ROOT, name), encoding="utf-8") as f:
        return f.read()


def data_uri(path, mime):
    with open(os.path.join(ROOT, path), "rb") as f:
        return "data:%s;base64,%s" % (mime, base64.b64encode(f.read()).decode("ascii"))


def main():
    html = read("index.html")

    # 1. 内联样式
    css = read("style.css")
    html = html.replace(
        '<link rel="stylesheet" href="style.css" />',
        "<style>\n%s\n</style>" % css,
    )

    # 2. 图标改成 data URI
    html = html.replace(
        '<link rel="apple-touch-icon" href="icons/icon-180.png" />',
        '<link rel="apple-touch-icon" href="%s" />' % data_uri("icons/icon-180.png", "image/png"),
    )
    html = html.replace(
        '<link rel="icon" type="image/svg+xml" href="icons/icon.svg" />',
        '<link rel="icon" type="image/svg+xml" href="%s" />' % data_uri("icons/icon.svg", "image/svg+xml"),
    )

    # 3. 去掉 manifest（单文件没有同目录资源）
    html = re.sub(r'\s*<link rel="manifest"[^>]*/>', "", html)

    # 4. 内联脚本（单文件版没有同目录的 sw.js，关掉注册）
    engine = read("engine.js")
    coach = read("coach.js")
    app = read("app.js").replace(
        "if ('serviceWorker' in navigator && window.isSecureContext) {",
        "if (false) {",
    )
    html = html.replace('<script src="engine.js"></script>', "<script>\n%s\n</script>" % engine)
    html = html.replace('<script src="coach.js"></script>', "<script>\n%s\n</script>" % coach)
    html = html.replace('<script src="app.js"></script>', "<script>\n%s\n</script>" % app)

    os.makedirs(DIST, exist_ok=True)
    out = os.path.join(DIST, "avalon-standalone.html")
    with open(out, "w", encoding="utf-8") as f:
        f.write(html)
    print("wrote %s (%.1f KB)" % (out, os.path.getsize(out) / 1024.0))


if __name__ == "__main__":
    main()
