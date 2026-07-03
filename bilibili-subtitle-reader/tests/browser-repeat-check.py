import asyncio
import os
import shutil
import sys
import tempfile
from pathlib import Path

from playwright.async_api import async_playwright


if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parents[1]
CHROME = Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")
ITERATIONS = int(os.environ.get("BSR_ITERATIONS", "10"))
PROFILE = os.environ.get("BSR_CHROME_PROFILE")
COPY_DEFAULT_PROFILE = os.environ.get("BSR_COPY_DEFAULT_PROFILE") == "1"
DEFAULT_USER_DATA = Path(os.environ.get("LOCALAPPDATA", "")) / "Google" / "Chrome" / "User Data"
CASES = [
    {
        "name": "first",
        "url": "https://www.bilibili.com/video/BV1F7EQ6tE7i/?spm_id_from=333.1007.tianma.1-2-2.click&vd_source=24ec7d014bc8d7ee1723e1045f6a2668",
        "expected_cid": "39003555346",
        "expected_start": "\u8fd9\u671f\u89c6\u9891\u5b9e\u6d4b\u4e00\u4e0b",
    },
    {
        "name": "second",
        "url": "https://www.bilibili.com/video/BV1yXE963ERm/?spm_id_from=333.788.recommend_more_video.1&trackid=web_related_0.router-related-2589621-49mtn.1781171604202.725&vd_source=24ec7d014bc8d7ee1723e1045f6a2668",
        "expected_cid": "39007948553",
        "expected_start": "ANTHROPIC\u5728\u4eca\u5929\u7ec8\u4e8e\u53d1\u5e03\u4e86",
    },
]


async def wait_for_panel(page):
    for _ in range(60):
        if await page.locator("#bsr-root .bsr-meta").count():
            break
        await page.wait_for_timeout(500)
    else:
        raise RuntimeError("subtitle reader panel did not attach")

    for _ in range(80):
        meta = await page.locator("#bsr-root .bsr-meta").inner_text()
        text = await page.locator("#bsr-root .bsr-content").inner_text()
        if "Loading subtitles" not in text and "loading sources" not in meta:
            return meta, text
        await page.wait_for_timeout(500)
    return (
        await page.locator("#bsr-root .bsr-meta").inner_text(),
        await page.locator("#bsr-root .bsr-content").inner_text(),
    )


async def main():
    profile = Path(PROFILE) if PROFILE else Path(tempfile.mkdtemp(prefix="bsr-playwright-"))
    launch_args = [
        f"--disable-extensions-except={ROOT}",
        f"--load-extension={ROOT}",
        "--autoplay-policy=no-user-gesture-required",
        "--disable-notifications",
    ]
    if COPY_DEFAULT_PROFILE and not PROFILE:
        copy_default_profile(profile)
        launch_args.append("--profile-directory=Default")

    try:
        async with async_playwright() as p:
            context = await p.chromium.launch_persistent_context(
                str(profile),
                executable_path=str(CHROME) if CHROME.exists() else None,
                headless=False,
                ignore_default_args=["--disable-extensions"],
                args=launch_args,
            )
            await context.route(
                "**/*",
                lambda route: (
                    route.abort()
                    if route.request.resource_type in {"image", "media", "font"}
                    else route.continue_()
                ),
            )
            page = context.pages[0] if context.pages else await context.new_page()
            results = []

            for case in CASES:
                for iteration in range(1, ITERATIONS + 1):
                    await page.goto(case["url"], wait_until="commit", timeout=30000)
                    meta, content = await wait_for_panel(page)
                    first_text = ""
                    if await page.locator("#bsr-root .bsr-text").count():
                        first_text = await page.locator("#bsr-root .bsr-text").first.inner_text()
                    ok_cid = f"cid:{case['expected_cid']}" in meta
                    no_sources = "subtitle sources:0" in meta or "No subtitle sources" in content
                    ok_text = first_text.startswith(case["expected_start"])
                    results.append((case["name"], iteration, ok_cid, ok_text, meta, first_text or content[:120]))
                    print(
                        f"{case['name']} #{iteration}: cid={ok_cid} text={ok_text} no_sources={no_sources} "
                        f"meta={meta!r} first={first_text[:60]!r}",
                        flush=True,
                    )

            await context.close()

        failures = [item for item in results if not item[2] or not item[3]]
        if failures:
            print("\nFAILURES:")
            for item in failures:
                print(item)
            raise SystemExit(1)

        print("\nAll browser repeat checks passed")
    finally:
        if not PROFILE:
            shutil.rmtree(profile, ignore_errors=True)


def copy_default_profile(target_root):
    source_default = DEFAULT_USER_DATA / "Default"
    target_default = target_root / "Default"
    target_default.mkdir(parents=True, exist_ok=True)

    for relative in [
        Path("Local State"),
        Path("Default") / "Preferences",
        Path("Default") / "Secure Preferences",
        Path("Default") / "Cookies",
        Path("Default") / "Network" / "Cookies",
    ]:
        source = DEFAULT_USER_DATA / relative
        target = target_root / relative
        if not source.exists():
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        try:
            shutil.copy2(source, target)
        except OSError as error:
            print(f"warning: could not copy {source}: {error}", flush=True)


if __name__ == "__main__":
    asyncio.run(main())
