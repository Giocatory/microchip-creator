"""Широкая регрессия интерфейса: каждый компонент, каждое демо, прокрутка панелей, сохранение проекта."""
import asyncio, sys, json
sys.path.insert(0, __import__("os").path.dirname(__file__))
from harness import *

async def main():
    r = Results()
    server, port = start_server()
    async with async_playwright() as p:
        browser, page, errors = await open_page(p, port, 1700, 1000)
        types = await page.evaluate("[...document.querySelectorAll('#componentLibrary > .library-group:not(.library-group--catalog):not(.library-group--results) .library-item')].map(e => e.dataset.componentType)")
        for index, t in enumerate(types):
            item = page.locator(f'#componentLibrary .library-item[data-component-type="{t}"]').first
            await item.scroll_into_view_if_needed()
            await item.drag_to(page.locator("#workspaceViewport"), target_position={"x": 60 + (index % 8) * 115, "y": 40 + ((index // 8) % 8) * 85})
        placed = await page.locator("#componentLayer .component").count()
        r.check(f"Drag&Drop каждого компонента библиотеки: {placed} из {len(types)}", placed == len(types), f"не добавлены: {len(types) - placed}")
        r.check("Перетаскивание всех компонентов — без ошибок JavaScript", not errors, "; ".join(errors[:3]))

        demo_ids = await page.evaluate("[...document.querySelectorAll('#demoSelect option')].map(o => o.value).filter(Boolean)")
        page.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
        broken = []
        for demo in demo_ids:
            errors.clear()
            await page.select_option("#demoSelect", demo)
            await page.wait_for_timeout(150)
            comps = await page.locator("#componentLayer .component").count()
            await page.click("#runSimulation"); await page.wait_for_timeout(450)
            await page.click("#stopSimulation")
            if comps < 1 or errors: broken.append(f"{demo}: компонентов {comps}, ошибки {errors[:1]}")
        r.check(f"Демо ({len(demo_ids)}): загружаются и запускаются без ошибок", not broken, " | ".join(broken[:3]))

        await page.select_option("#demoSelect", "knight-rider"); await page.wait_for_timeout(150)
        await page.locator("#componentLayer .component").first.click(position={"x": 40, "y": 14})
        await page.click("#codeTab"); await page.wait_for_timeout(200)
        info = await page.evaluate("""(() => { const panel = document.querySelector('#codePanel'); const dev = document.querySelector('.developer-tools');
            panel.scrollTop = 0; const sh = panel.scrollHeight, ch = panel.clientHeight; panel.scrollTop = 99999;
            return { scrollable: sh > ch, scrolledTo: panel.scrollTop, devHeight: dev ? dev.getBoundingClientRect().height : -1, editor: document.querySelector('.code-editor-wrap').getBoundingClientRect().height }; })()""")
        r.check("Правая панель кода: содержимое прокручивается до конца", info["scrolledTo"] > 0 or not info["scrollable"], json.dumps(info))
        r.check("Отладчик не сжат в ноль (высота ≥ 60 px)", info["devHeight"] >= 60, f"высота {info['devHeight']:.0f}")
        r.check("Редактор кода сохраняет высоту ≥ 180 px", info["editor"] >= 180, f"{info['editor']:.0f}")
        await page.click("#propertiesTab")
        await page.set_viewport_size({"width": 1366, "height": 640}); await page.wait_for_timeout(150)
        await page.click("#codeTab")
        small = await page.evaluate("""(() => { const panel = document.querySelector('#codePanel'); panel.scrollTop = 99999; const rect = panel.getBoundingClientRect(); return { h: rect.height, scrolled: panel.scrollTop, sh: panel.scrollHeight }; })()""")
        r.check("Маленькое окно (1366×640): панель кода всё ещё прокручивается", small["h"] > 100 and small["scrolled"] > 0, json.dumps(small))
        await page.set_viewport_size({"width": 1700, "height": 1000}); await page.click("#propertiesTab")

        await page.select_option("#demoSelect", "rc-scope"); await page.wait_for_timeout(150)
        pt = await page.evaluate("(() => { const p = document.querySelector('#wiresLayer .wire-hit'); const l = p.getTotalLength(); const m = p.getPointAtLength(l/2); const ctm = p.getScreenCTM(); return {x: m.x*ctm.a+ctm.e, y: m.y*ctm.d+ctm.f}; })()")
        await page.mouse.move(pt["x"], pt["y"]); await page.mouse.down(); await page.mouse.move(pt["x"] + 5, pt["y"] - 70, steps=6); await page.mouse.move(pt["x"] + 10, pt["y"] - 100, steps=4); await page.mouse.up()
        comp = page.locator("#componentLayer .component").nth(1); await comp.hover()
        hb = await comp.locator(".component__resize").bounding_box()
        await page.mouse.move(hb["x"] + 6, hb["y"] + 6); await page.mouse.down(); await page.mouse.move(hb["x"] + 70, hb["y"] + 50, steps=6); await page.mouse.up()
        bends = await page.locator("#wiresLayer .wire-handle").count(); size_before = (await comp.bounding_box())["width"]
        await page.click("#saveProject"); await page.wait_for_timeout(200)
        await page.reload(); await page.wait_for_selector("#componentLibrary .library-item"); await page.wait_for_timeout(300)
        r.check("Проект восстановлен после перезагрузки (компоненты)", await page.locator("#componentLayer .component").count() >= 5)
        r.check("После перезагрузки сохранились изгибы провода", await page.locator("#wiresLayer .wire-handle").count() == bends and bends >= 1, f"было {bends}")
        size_after = (await page.locator("#componentLayer .component").nth(1).bounding_box())["width"]
        r.check("После перезагрузки сохранился размер карточки", abs(size_after - size_before) < 6, f"{size_before:.0f} → {size_after:.0f}")

        errors.clear()
        resistor = page.locator("#componentLayer .component", has_text="Резистор").first
        await resistor.click(position={"x": 40, "y": 14}); await page.wait_for_timeout(150)
        field = page.locator("#componentDynamicProperties input.number-setting").first
        r.check("Инспектор: поле номинала в инженерной записи", await field.count() == 1)
        if await field.count():
            await field.fill("4k7"); await field.press("Enter"); await page.wait_for_timeout(100)
            r.check("Ввод «4k7» → «4.7 kΩ»", await field.input_value() == "4.7 kΩ", await field.input_value())
        r.check("Инспектор: без ошибок JavaScript", not errors, "; ".join(errors[:2]))
        await browser.close()
    server.shutdown()
    print(f"\nПровалено: {r.failed}" if r.failed else "\nРегрессия UI: все проверки пройдены.")
    sys.exit(1 if r.failed else 0)

asyncio.run(main())
