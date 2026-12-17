import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { locales } from '../public/locales.mjs';

const base = JSON.parse(await readFile('public/manifest.json', 'utf8'));
const html = await readFile('public/index.html', 'utf8');
const options = Array.from(html.matchAll(/<option value="([^"]+)"/g), match => match[1]);
assert.deepEqual(options.sort(), Object.keys(locales).sort(), 'Languages must match the selector');
const required = Object.keys(locales['ru-RU']).sort();
for (const [lang, labels] of Object.entries(locales)) {
  assert.deepEqual(Object.keys(labels).sort(), required, 'Incomplete translation for ' + lang);
  assert.ok(Object.values(labels).every(text => text.trim()), 'Empty translation for ' + lang);
  const manifest = {
    ...base,
    id: '/',
    lang,
    dir: lang.startsWith('ar-') ? 'rtl' : 'ltr',
    name: labels.title,
    short_name: labels.title,
    description: labels.description,
  };
  await writeFile(`public/manifest.${lang}.json`, JSON.stringify(manifest, null, 2));
}
