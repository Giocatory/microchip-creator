"""Обход интерфейса: инспектор каждого компонента, запуск каждой платы, все вкладки."""
import asyncio, sys, json
sys.path.insert(0, __import__("os").path.dirname(__file__))
from harness import *

async def main():
    r = Results()
    server, port = start_server()
    async with async_playwright() as p:
        browser, page, errors = await open_page(p, port, 1700, 1000)
        page.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
        types = await page.evaluate("[...document.querySelectorAll('#componentLibrary > .library-group:not(.library-group--catalog):not(.library-group--results) .library-item')].map(e => e.dataset.componentType)")
        bad = []
        for t in types:
            errors.clear()
            await page.click("#clearWorkspace"); await page.wait_for_timeout(30)
            item = page.locator(f'#componentLibrary .library-item[data-component-type="{t}"]').first
            await item.scroll_into_view_if_needed()
            await item.drag_to(page.locator("#workspaceViewport"), target_position={"x": 200, "y": 150})
            await page.locator("#componentLayer .component").first.click(position={"x": 25, "y": 8}, force=True)
            await page.wait_for_timeout(20)
            if errors: bad.append(f"{t}: {errors[0][:80]}")
        r.check(f"Инспектор: все {len(types)} компонентов выбираются и показывают настройки без ошибок", not bad, " | ".join(bad[:3]))

        boards = await page.evaluate("[...document.querySelectorAll('#componentLibrary .library-item')].map(e => e.dataset.componentType).filter(t => /^(microcontroller|arduino-|esp|pi-)/.test(t))")
        bad = []
        for t in dict.fromkeys(boards):
            errors.clear()
            await page.click("#clearWorkspace"); await page.wait_for_timeout(30)
            item = page.locator(f'#componentLibrary > .library-group:not(.library-group--catalog) .library-item[data-component-type="{t}"]').first
            await item.scroll_into_view_if_needed()
            await item.drag_to(page.locator("#workspaceViewport"), target_position={"x": 200, "y": 100})
            await page.locator("#componentLayer .component").first.click(position={"x": 60, "y": 14}, force=True)
            await page.click("#codeTab"); await page.wait_for_timeout(60)
            editor_has_text = len((await page.input_value("#codeEditor")).strip()) > 20
            await page.click("#uploadFirmware"); await page.click("#runSimulation"); await page.wait_for_timeout(350)
            error_count = await page.locator("#simulationDiagnostics .diagnostic--error").count()
            await page.click("#stopSimulation"); await page.click("#propertiesTab")
            if errors or error_count or not editor_has_text: bad.append(f"{t}: ошибки={errors[:1]} диагностик={error_count} код={editor_has_text}")
        r.check(f"Платы ({len(set(boards))}): добавление, программа по умолчанию и запуск без ошибок", not bad, " | ".join(bad[:3]))

        errors.clear()
        await page.select_option("#demoSelect", "keypad-scan"); await page.wait_for_timeout(150)
        await page.locator("#componentLayer .component").first.click(position={"x": 60, "y": 14}, force=True)
        await page.click("#codeTab"); await page.click("#runSimulation"); await page.wait_for_timeout(600)
        tabs = await page.evaluate("[...document.querySelectorAll('[data-dev-tab]')].map(b => b.dataset.devTab)")
        for tab in tabs:
            await page.evaluate(f"document.querySelector('[data-dev-tab=\"{tab}\"]').click()"); await page.wait_for_timeout(80)
        r.check(f"Вкладки разработчика ({', '.join(tabs)}) открываются без ошибок", not errors, "; ".join(errors[:2]))
        await page.click("#stopSimulation")
        await browser.close()
    server.shutdown()
    print(f"\nПровалено: {r.failed}" if r.failed else "\nОбход UI: все проверки пройдены.")
    sys.exit(1 if r.failed else 0)

asyncio.run(main())
