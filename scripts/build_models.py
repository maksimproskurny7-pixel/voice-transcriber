"""Build the static GigaAM application. Only build machines contact the model registry."""
import base64
import hashlib
import json
import re
import shutil
import tarfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import Request, urlopen

PUBLIC = Path('public')
OUT = Path('dist')
CACHE = Path('.model-cache')
REVISION = 'b383b237364db47ff2e0682cde51be5396c97b7b'
REPO = 'https://huggingface.co/ai-babai/gigaam-v4-onnx/resolve/'
ORT = 'https://registry.npmjs.org/onnxruntime-web/-/onnxruntime-web-1.31.1.tgz'
EXPECTED = {
    'model.int8.onnx': '0f61ec8ca69517cb68e24531c5000053b80ab84cf7071cc294571edfae493462',
    'preprocessor.onnx': '16766f24ee0b35f680854a1798e65dfc011fe818094b3e29c9fc3a86871d3a7b',
    'tokens.txt': 'c6a37fab667d53c37e66835c90083808daa116c3993c5e93ce518b5a3896de6e',
    'ort.tgz': 'bdccdb9fbb9ab537247c0c734e9b1d2b1b338b4f2a09faa58f0dc1cfa27c312c',
}


def digest(path):
    out = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            out.update(chunk)
    return out.hexdigest()


def acquire(name):
    path = CACHE / name
    if path.exists() and digest(path) == EXPECTED[name]:
        return
    temp = CACHE / (name + '.partial')
    for attempt in range(3):
        try:
            revision = REVISION if attempt != 1 else 'main'
            url = ORT if name == 'ort.tgz' else REPO + revision + '/ctc-e2e/' + name
            if attempt and name != 'ort.tgz':
                url += '?download=true'
            print('Downloading', name, 'attempt', attempt+1, flush=True)
            with urlopen(Request(url, headers={'User-Agent':'VoiceTranscriberBuild/2'}), timeout=150) as r:
                with temp.open('wb') as f:
                    shutil.copyfileobj(r, f, length=1024 * 1024)
            if digest(temp) != EXPECTED[name]:
                raise ValueError('Unexpected checksum: ' + name)
            temp.replace(path)
            return
        except Exception as e:
            if attempt == 2:
                raise
            print(name, type(e).__name__, 'retrying', flush=True)
            time.sleep(2 + attempt)


def read(name):
    return (PUBLIC / name).read_text(encoding='utf-8')


def build():
    CACHE.mkdir(exist_ok=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(acquire, EXPECTED))
    if OUT.exists():
        shutil.rmtree(OUT)
    (OUT / 'models').mkdir(parents=True)
    shutil.copytree(PUBLIC / 'licenses', OUT / 'licenses')
    for name in ('manifest.json','icon-192.svg','icon-512.svg'):
        shutil.copyfile(PUBLIC/name, OUT/name)

    with tarfile.open(CACHE/'ort.tgz', 'r:gz') as f:
        ort = f.extractfile('package/dist/ort.wasm.bundle.min.mjs').read().decode()
        wasm = f.extractfile('package/dist/ort-wasm-simd-threaded.wasm').read()

    # Supply the runtime binary explicitly and run a single classic worker for broad compatibility.
    ort = ort.split('//# sourceMappingURL=')[0]
    export = re.search(r'(\w+) as default', ort).group(1)
    ort = re.sub(r'export\{[^}]+\};\s*$', '', ort).replace('import.meta.url','self.location.href')
    worker = ort + '\n;(' + read('recognition.js') + ')(' + export + ');'
    worker_path = 'engine-' + hashlib.sha256(worker.encode()).hexdigest()[:20] + '.js'
    (OUT / worker_path).write_bytes(worker.encode())

    parts = []
    sizes = {}
    chunk = 8 * 1024 * 1024
    for key, body in [('wasm',wasm), ('mel',(CACHE/'preprocessor.onnx').read_bytes()),
                      ('weights',(CACHE/'model.int8.onnx').read_bytes())]:
        sizes[key] = len(body)
        for offset in range(0,len(body),chunk):
            block = body[offset:offset+chunk]
            sha = hashlib.sha256(block).hexdigest()
            (OUT/'models'/(sha+'.bin')).write_bytes(block)
            parts.append([key,offset,len(block),sha])
    tokens = [line.rsplit(' ',1)[0].replace('▁',' ') for line in
              (CACHE/'tokens.txt').read_text(encoding='utf-8').splitlines()]
    assert len(tokens) == 146 and tokens[-1] == '<blk>'
    data = dict(sizes=sizes,parts=parts,tokens=tokens,worker='/'+worker_path)

    # Deliver the controls and their styles with the first HTML response.
    script = "'use strict';\nconst runtime=" + json.dumps(data,ensure_ascii=False) + ';\n'
    script += read('loader.js') + '\n' + read('app.js')
    css = read('styles.css')
    def csp(s):
        return base64.b64encode(hashlib.sha256(s.encode()).digest()).decode()
    html = read('index.html').replace('SCRIPT_DIGEST',csp(script)).replace('STYLE_DIGEST',csp(css))
    html = html.replace('<!-- STYLES -->','<style>'+css+'</style>')
    html = html.replace('<!-- APPLICATION -->','<script>'+script+'</script>')
    (OUT/'index.html').write_bytes(html.encode())
    # This path bypasses the previous offline shell on a first visit after upgrading.
    for name in ('gigaam.html', 'themes.html'):
        (OUT / name).write_bytes(html.encode())

    sw = read('sw.js').replace('ENGINE_PATH','/'+worker_path)
    version = hashlib.sha256((sw + html + read('manifest.json') + read('icon-192.svg') +
                              read('icon-512.svg')).encode()).hexdigest()[:16]
    (OUT/'sw.js').write_bytes(sw.replace('RELEASE_ID',version).encode())
    print('GigaAM v4',version,len(parts),'parts',sum(sizes.values()),'bytes')


if __name__ == '__main__':
    build()
