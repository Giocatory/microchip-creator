"""e2e-проверки интерфейса в настоящем Chromium. Запуск: npm run e2e (нужны python3 + playwright)."""
import asyncio, sys, json
sys.path.insert(0, __import__("os").path.dirname(__file__))
from harness import *

async def box(page, selector, nth=0):
    return await page.locator(selector).nth(nth).bounding_box()

async def drop_from_library(page, item_locator, x, y):
    await item_locator.drag_to(page.locator("#workspaceViewport"), target_position={"x": x, "y": y})

async def main():
    r = Results()
    server, port = start_server()
    async with async_playwright() as p:
        browser, page, errors = await open_page(p, port)
        r.check("Страница загружается без ошибок JavaScript", not errors, "; ".join(errors[:3]))
        r.check("Библиотека: базовые компоненты + каталог деталей", await page.locator("#componentLibrary .library-item").count() >= 90 and await page.locator("#presetCatalog").count() == 1)

        resistor = page.locator('#componentLibrary .library-item[data-component-type="resistor"]').first
        await drop_from_library(page, resistor, 300, 200)
        r.check("Drag&Drop из библиотеки: резистор появился на поле", await page.locator("#componentLayer .component").count() == 1)
        led = page.locator('#componentLibrary .library-item[data-component-type="led"]').first
        await drop_from_library(page, led, 600, 220)
        r.check("Drag&Drop: второй компонент (LED)", await page.locator("#componentLayer .component").count() == 2)

        comp = page.locator("#componentLayer .component").first
        before = await comp.bounding_box()
        await page.mouse.move(before["x"] + 30, before["y"] + 12)
        await page.mouse.down(); await page.mouse.move(before["x"] + 130, before["y"] + 92, steps=8); await page.mouse.up()
        after = await comp.bounding_box()
        r.check("Перемещение компонента мышью по полю", abs(after["x"] - before["x"] - 100) < 12 and abs(after["y"] - before["y"] - 80) < 12, f"dx={after['x']-before['x']:.0f} dy={after['y']-before['y']:.0f}")

        pins = page.locator("#componentLayer .component").first.locator(".pin")
        pin_b = await pins.nth(1).bounding_box()
        led_pin = await page.locator("#componentLayer .component").nth(1).locator(".pin").first.bounding_box()
        await page.mouse.move(pin_b["x"] + pin_b["width"] / 2, pin_b["y"] + pin_b["height"] / 2)
        await page.mouse.down(); await page.mouse.move(led_pin["x"] + 3, led_pin["y"] + 3, steps=10)
        await page.mouse.move(led_pin["x"] + led_pin["width"] / 2, led_pin["y"] + led_pin["height"] / 2, steps=3); await page.mouse.up()
        r.check("Соединение пинов: провод создан", await page.locator("#wiresLayer .wire-group").count() == 1)

        pt = await page.evaluate("(() => { const p = document.querySelector('#wiresLayer .wire-hit'); const l = p.getTotalLength(); const m = p.getPointAtLength(l/2); const ctm = p.getScreenCTM(); return {x: m.x*ctm.a+ctm.e, y: m.y*ctm.d+ctm.f}; })()")
        await page.mouse.move(pt["x"], pt["y"]); await page.mouse.down(); await page.mouse.move(pt["x"] + 10, pt["y"] + 60, steps=6); await page.mouse.move(pt["x"] + 20, pt["y"] + 110, steps=6); await page.mouse.up()
        r.check("Изгиб провода: появилась путевая точка", await page.locator("#wiresLayer .wire-handle").count() == 1)
        await page.locator("#wiresLayer .wire-handle").first.dblclick(force=True)
        r.check("Двойной щелчок по точке удаляет изгиб", await page.locator("#wiresLayer .wire-handle").count() == 0)

        comp = page.locator("#componentLayer .component").first
        await comp.hover()
        handle = comp.locator(".component__resize")
        hb = await handle.bounding_box(); cb = await comp.bounding_box()
        await page.mouse.move(hb["x"] + 6, hb["y"] + 6); await page.mouse.down(); await page.mouse.move(hb["x"] + 90, hb["y"] + 60, steps=8); await page.mouse.up()
        cb2 = await comp.bounding_box()
        r.check("Изменение размера карточки за угол", cb2["width"] > cb["width"] + 40 and cb2["height"] > cb["height"] + 20, f"{cb['width']:.0f}×{cb['height']:.0f} → {cb2['width']:.0f}×{cb2['height']:.0f}")

        await page.fill("#componentSearch", "4k7")
        await page.wait_for_selector("#presetResults .library-item")
        found = await page.locator("#presetResults .library-item").count()
        first = page.locator("#presetResults .library-item").first
        title = (await first.locator("strong").inner_text())
        await drop_from_library(page, first, 300, 520)
        n = await page.locator("#componentLayer .component").count()
        r.check(f"Каталог: поиск «4k7» ({found} шт.) и перетаскивание «{title}»", found >= 1 and n == 3 and "4.7" in title)
        await page.fill("#componentSearch", "")
        r.check("Поиск очищен: каталог снова виден", await page.locator("#presetCatalog").is_visible())

        inspector_before = await page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--inspector-width')")
        rb = await box(page, "#resizeInspector")
        await page.mouse.move(rb["x"] + 3, rb["y"] + 200); await page.mouse.down(); await page.mouse.move(rb["x"] - 120, rb["y"] + 200, steps=8); await page.mouse.up()
        inspector_after = await page.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--inspector-width')")
        r.check("Разделитель: правая панель стала шире", int(inspector_after.replace("px", "")) > int(inspector_before.replace("px", "") or 0) + 80, f"{inspector_before} → {inspector_after}")
        await browser.close()
    server.shutdown()
    print(f"\nПровалено: {r.failed}" if r.failed else "\nUI e2e: все проверки пройдены.")
    sys.exit(1 if r.failed else 0)

asyncio.run(main())
