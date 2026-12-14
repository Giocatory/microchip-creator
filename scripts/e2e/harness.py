"""Общая обвязка e2e-тестов: статический сервер + Chromium (Playwright)."""
import asyncio, http.server, socketserver, threading, os, functools, sys
from playwright.async_api import async_playwright

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass

def start_server():
    handler = functools.partial(Quiet, directory=ROOT)
    server = socketserver.ThreadingTCPServer(("127.0.0.1", 0), handler)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server, server.server_address[1]

class Results:
    def __init__(self): self.failed = 0
    def check(self, name, ok, extra=""):
        print(("OK   " if ok else "FAIL ") + name + (f" — {extra}" if extra else ""))
        if not ok: self.failed += 1

async def open_page(p, port, width=1600, height=950):
    browser = await p.chromium.launch()
    page = await browser.new_page(viewport={"width": width, "height": height})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)
    await page.goto(f"http://127.0.0.1:{port}/index.html")
    await page.wait_for_selector("#componentLibrary .library-item")
    return browser, page, errors
