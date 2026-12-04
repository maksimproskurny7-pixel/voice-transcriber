"""Package the official Vosk models in the archive layout used by vosk-browser."""
import json
import shutil
import tarfile
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path, PurePosixPath
from urllib.request import urlopen
from zipfile import ZipFile

PUBLIC = Path("public")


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
    shutil.copyfile("node_modules/vosk-browser/dist/vosk.js", PUBLIC / "vosk.js")
    (PUBLIC / "models").mkdir(exist_ok=True)
    names = json.loads((PUBLIC / "speech-models.json").read_text())
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(prepare, names.values()))
