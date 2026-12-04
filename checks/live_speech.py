import base64
import os
import re
from pathlib import Path
from playwright.sync_api import sync_playwright

url = "https://voice-transcriber-d7vy.vercel.app/"
speech = base64.b64encode((Path(os.environ["RUNNER_TEMP"]) / "russian.wav").read_bytes()).decode()
with sync_playwright() as pw:
    errors = []
    for name in ("chromium", "firefox", "webkit"):
        browser = getattr(pw, name).launch()
        try:
            page = browser.new_page()
            page.goto(url)
            page.evaluate("""async encoded => {
                const audio = new AudioContext();
                const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
                const buffer = await audio.decodeAudioData(bytes.buffer);
                const source = audio.createBufferSource();
                source.buffer = buffer;
                source.loop = true;
                const output = audio.createMediaStreamDestination();
                source.connect(output);
                navigator.mediaDevices.getUserMedia = async () => {
                    await audio.resume();
                    source.start();
                    return output.stream;
                };
            }""", speech)
            page.get_by_role("button", name="Start or stop recording").click()
            partial = page.locator("#iText")
            partial.filter(has_text=re.compile("[а-яё]", re.I)).wait_for(timeout=150000)
            print(name, "during recording:", partial.inner_text(), flush=True)
            assert page.locator("#btnLabel").inner_text() == "Stop"
            page.get_by_role("button", name="Start or stop recording").click()
            page.locator(".transcript__segment:not(.transcript__interim)").first.wait_for()
        except Exception as error:
            print(name, "diagnostics:", page.locator("#diagLog").text_content(), flush=True)
            errors.append(f"{name}: {error}")
        finally:
            browser.close()
    if errors:
        raise RuntimeError("\n".join(errors))
