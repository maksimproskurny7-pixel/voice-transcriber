import sys
import base64
import os
import re
from pathlib import Path
from playwright.sync_api import sync_playwright

url = "https://voice-transcriber-d7vy.vercel.app/"
speech = base64.b64encode((Path(os.environ["RUNNER_TEMP"]) / "russian.wav").read_bytes()).decode()
with sync_playwright() as pw:
    errors = []
    for name in sys.argv[1:] or ("chromium", "firefox", "webkit", "chrome", "msedge"):
        if name in ("chrome", "msedge"):
            browser = pw.chromium.launch(channel=name)
        else:
            browser = getattr(pw, name).launch()
        try:
            page = browser.new_page()
            page.on("console", lambda m: print(name, m.type, m.text[:500], flush=True) if m.type in ("error", "warning") else None)
            page.on("pageerror", lambda e: print(name, "page error:", e, flush=True))
            page.on("response", lambda r: print(name, r.status, r.url, flush=True) if "model" in r.url or "vosk" in r.url else None)
            page.goto(url)
            page.evaluate("""async encoded => {
                const NativeContext = window.AudioContext || window.webkitAudioContext;
                let audio;
                window.AudioContext = class extends NativeContext {
                    constructor(...args) { super(...args); audio = this; }
                };
                navigator.mediaDevices.getUserMedia = async () => {
                    const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
                    const buffer = await audio.decodeAudioData(bytes.buffer);
                    const source = audio.createBufferSource();
                    source.buffer = buffer;
                    source.loop = true;
                    const output = audio.createMediaStreamDestination();
                    source.connect(output);
                    window.testSource = source;
                    window.playTestSpeech = () => source.start();
                    return output.stream;
                };
            }""", speech)
            page.get_by_role("button", name="Start or stop recording").click()
            page.get_by_text("Listening…", exact=True).first.wait_for(timeout=90000)
            page.evaluate("window.playTestSpeech()")
            partial = page.locator("#iText")
            partial.filter(has_text=re.compile(r"(один|два|три|четыре|пять|шесть|семь|восемь|девять|десять)", re.I)).wait_for(timeout=70000)
            print(name, "during recording:", partial.inner_text(), flush=True)
            assert page.locator("#btnLabel").inner_text() == "Stop"
            page.get_by_role("button", name="Start or stop recording").click()
            page.locator(".transcript__segment:not(.transcript__interim)").first.wait_for()
        except Exception as error:
            print(name, "error:", page.locator("#errorText").text_content(), "diagnostics:", page.locator("#diagLog").text_content(), flush=True)
            errors.append(f"{name}: {error}")
        finally:
            browser.close()
    if errors:
        raise RuntimeError("\n".join(errors))
