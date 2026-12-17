"""Package the Russian Vosk model in the archive layout used by vosk-browser."""
import base64
import hashlib
import json
import re
import shutil
import tarfile
import tempfile
from pathlib import Path, PurePosixPath
from urllib.request import urlopen
from zipfile import ZipFile

SOURCE = Path("public")
PUBLIC = Path("dist")


def build_page():
    # One response is sufficient to paint the UI and attach all controls.
    # Keep the separate files available to older pages during the upgrade.
    PUBLIC.mkdir(exist_ok=True)
    for asset in ("app.js", "styles.css", "icon-192.svg", "icon-512.svg",
                  "manifest.json", "speech-models.json", "microphone.js"):
        shutil.copyfile(SOURCE / asset, PUBLIC / asset)
    html = (SOURCE / "index.html").read_text()
    css = (SOURCE / "styles.css").read_text()
    js = (SOURCE / "app.js").read_text()
    html = html.replace('<link rel="stylesheet" href="styles.css">', f"<style>{css}</style>")
    html = html.replace('<script type="module" src="app.js"></script>', f"<script>{js}</script>")
    (PUBLIC / "index.html").write_text(html)


def version_service_worker():
    # Cache-first visits must still pick up the next release.
    sw = (SOURCE / "sw.js").read_text()
    digest = hashlib.sha256(sw.encode())
    for path in sorted(PUBLIC.iterdir()):
        if path.is_file() and path.name != "sw.js":
            digest.update(path.read_bytes())
    (PUBLIC / "sw.js").write_text(sw.replace("vt-dev", "vt-" + digest.hexdigest()[:16]))


def build_worker():
    """Serve the pinned vosk-browser 0.0.8 worker directly, without a blob URL."""
    bundle = Path("node_modules/vosk-browser/dist/vosk.js").read_text()
    # Keep support for tabs opened before the new client was deployed.
    (PUBLIC / "vosk.js").write_text(bundle)
    match = re.search(r"var WorkerFactory = createBase64WorkerFactory\('([^']+)', null, false\);", bundle)
    if not match:
        raise ValueError("Check vosk-browser worker format before upgrading")
    worker = base64.b64decode(match[1], validate=True).decode()

    def replace_once(old, new):
        nonlocal worker
        if worker.count(old) != 1:
            raise ValueError(f"Unexpected vosk-browser worker code: {old}")
        worker = worker.replace(old, new)

    # The model can still run from memory when browser storage is restricted.
    replace_once("this.Vosk.FS.mount(this.Vosk.IDBFS, {}, storagePath);", """
        try {
            if (!self.indexedDB) throw new Error('Storage unavailable');
            this.Vosk.FS.mount(this.Vosk.IDBFS, {}, storagePath);
        } catch {
            this.volatile = true;
            ctx.postMessage({ event: 'memory' });
            return;
        }
    """)
    replace_once("return this.Vosk.syncFilesystem(true);", """
        return this.Vosk.syncFilesystem(true).catch(() => {
            this.Vosk.FS.unmount(storagePath);
            this.volatile = true;
            ctx.postMessage({ event: 'memory' });
        });
    """)
    replace_once("return this.Vosk.syncFilesystem(false);", """
        if (!this.volatile) return this.Vosk.syncFilesystem(false).catch(() => {
            ctx.postMessage({ event: 'memory' });
        });
    """)
    replace_once("bytesWritten=bytesWritten+value.length;", """
        const previous = bytesWritten;
        bytesWritten += value.length;
        if (length && Math.floor(previous * 100 / length) !== Math.floor(bytesWritten * 100 / length))
            self.postMessage({event: 'progress', percent: Math.floor(bytesWritten * 100 / length)});
    """)
    replace_once("yield writeStreamToFile(response.body.getReader(),file,contentLength);", """
        if (response.body && response.body.getReader) {
            yield writeStreamToFile(response.body.getReader(),file,contentLength);
        } else {
            const data = new Uint8Array(yield response.arrayBuffer());
            FS.write(file, data, 0, data.length);
        }
    """)
    # Avoid serializing the entire microphone buffer for disabled debug logs.
    replace_once("this.logger.debug(JSON.stringify(message));", "")
    (PUBLIC / "vosk-worker.js").write_text(worker)


def pack_model(source, destination):
    with ZipFile(source) as archive:
        configs = [name for name in archive.namelist() if name.endswith("/conf/mfcc.conf")]
        if len(configs) != 1:
            raise ValueError(f"Expected one acoustic configuration in {destination.name}")
        root = PurePosixPath(configs[0]).parents[1]
        archive.getinfo(str(root / "am/final.mdl"))
        with tarfile.open(destination, "w:gz", compresslevel=3, format=tarfile.GNU_FORMAT) as tar:
            directories = set()
            for entry in archive.infolist():
                path = PurePosixPath(entry.filename)
                if entry.is_dir() or not path.is_relative_to(root) or ".." in path.parts:
                    continue
                target = "model" / path.relative_to(root)
                for parent in reversed(target.parents):
                    if parent != PurePosixPath(".") and parent not in directories:
                        directory = tarfile.TarInfo(str(parent))
                        directory.type = tarfile.DIRTYPE
                        directory.mode = 0o755
                        tar.addfile(directory)
                        directories.add(parent)
                member = tarfile.TarInfo(str(target))
                member.size = entry.file_size
                with archive.open(entry) as data:
                    tar.addfile(member, data)


def prepare(name):
    archive = f"vosk-model-{name}"
    destination = PUBLIC / "models" / f"{archive}.tar.gz"
    for attempt in range(3):
        try:
            with tempfile.TemporaryFile() as source:
                with urlopen(f"https://alphacephei.com/vosk/models/{archive}.zip", timeout=90) as response:
                    shutil.copyfileobj(response, source)
                source.seek(0)
                pack_model(source, destination)
            print(f"Packaged {name}", flush=True)
            return
        except Exception:
            if attempt == 2:
                raise


if __name__ == "__main__":
    build_page()
    build_worker()
    version_service_worker()
    (PUBLIC / "models").mkdir(exist_ok=True)
    models = json.loads((PUBLIC / "speech-models.json").read_text())
    prepare(models["ru"])
