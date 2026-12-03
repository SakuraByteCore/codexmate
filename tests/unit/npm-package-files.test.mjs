import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'));

test('npm package includes plugins directory for Web UI runtime imports', () => {
    const files = Array.isArray(pkg.files) ? pkg.files : [];
    assert.ok(files.includes('plugins/'), 'package.json files must include plugins/');
});

test('npm tarball contains the runtime entry points and stays within its size budget', () => {
    const packCommand = process.env.npm_execpath;
    const args = ['pack', '--dry-run', '--json', '--ignore-scripts'];
    const [archive] = JSON.parse(execFileSync(packCommand ? process.execPath : 'npm',
        packCommand ? [packCommand, ...args] : args, {
            cwd: projectRoot, encoding: 'utf8', timeout: 15000,
            shell: !packCommand && process.platform === 'win32'
        }));
    const shipped = new Set(archive.files.map(entry => entry.path));
    const locales = 'web-ui/modules/i18n/locales/';
    for (const entry of [pkg.main, pkg.bin.codexmate.replace(/^\.\//, ''), 'cli/desktop-release.js',
        'web-ui.html', 'web-ui/app.js', 'web-ui/logic.mjs', 'web-ui/index.html', 'web-ui/styles.css',
        'web-ui/source-bundle.cjs', 'web-ui/res/web-ui-render.precompiled.js',
        'web-ui/res/vue.global.prod.js', 'web-ui/res/vue.runtime.global.prod.js', 'plugins/registry.mjs',
        'skills/context-recovery/SKILL.md', 'skills/context-recovery/scripts/search_sessions.py',
        ...['zh', 'zh-tw', 'en', 'ja', 'vi', 'expand', 'keys'].map(name => `${locales}${name}.mjs`)]) {
        assert(shipped.has(entry), `missing from npm package: ${entry}`);
    }
    assert(![...shipped].some(file => file.startsWith('tools/i18n/') || file.startsWith('tools/dev/generate-')),
        'developer sources must not duplicate the generated runtime assets');
    // Allow small feature growth, but catch either asset reverting to its old representation.
    assert(archive.size <= 1_080_000, `npm tarball: ${archive.size} > 1080000 bytes`);
    assert(archive.unpackedSize <= 5_450_000, `unpacked package: ${archive.unpackedSize} > 5450000 bytes`);
});
