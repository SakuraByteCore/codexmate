import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import { createSkillsMethods } from '../../web-ui/modules/skills.methods.mjs';
import {
    readBundledWebUiCss,
    readBundledWebUiHtml
} from './helpers/web-ui-source.mjs';

const require = createRequire(import.meta.url);
const { backupSkills } = require('../../cli/skills.js');

test('backupSkills exports every current-target skill with a manifest', async () => {
    const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-backup-test-'));
    const skillsDir = path.join(tempHome, 'skills');
    const alpha = path.join(skillsDir, 'alpha');
    const incomplete = path.join(skillsDir, 'incomplete');
    fs.mkdirSync(alpha, { recursive: true });
    fs.mkdirSync(incomplete, { recursive: true });
    fs.writeFileSync(path.join(alpha, 'SKILL.md'), '# alpha\n', 'utf8');
    fs.writeFileSync(path.join(alpha, 'helper.js'), 'export default 1;\n', 'utf8');
    fs.writeFileSync(path.join(incomplete, 'notes.txt'), 'keep\n', 'utf8');

    try {
        const script = `const { backupSkills } = require(${JSON.stringify(path.resolve('cli/skills.js'))}); backupSkills({ targetApp: 'codex' }).then((result) => console.log(JSON.stringify(result)));`;
        const output = execFileSync(process.execPath, ['-e', script], {
            encoding: 'utf8',
            env: { ...process.env, CODEX_HOME: tempHome }
        });
        const result = JSON.parse(output.trim());
        assert.ifError(result.error);
        assert.strictEqual(result.exported.length, 2);
        assert.match(result.fileName, /^codex-skills-backup-.+\.zip$/);
        assert.strictEqual(result.backup.format, 'codexmate-skills-backup');
        assert.strictEqual(result.backup.targetApp, 'codex');
        assert.deepStrictEqual(
            result.backup.skills.map((item) => item.name).sort(),
            ['alpha', 'incomplete']
        );
        assert.strictEqual(result.backup.skills.find((item) => item.name === 'alpha').hasSkillFile, true);
        assert.strictEqual(result.backup.skills.find((item) => item.name === 'incomplete').hasSkillFile, false);
    } finally {
        fs.rmSync(tempHome, { recursive: true, force: true });
    }
});

test('skill tab exposes backup and selected-export actions', () => {
    const html = readBundledWebUiHtml();
    const styles = readBundledWebUiCss();

    assert.match(html, /@click="backupCurrentSkills"/);
    assert.match(html, /@click="exportMarketSelectedSkills"/);
    assert.match(html, /class="skills-market-selection-bar"/);
    assert.match(html, /@change="toggleAllSkillsMarketSelection"/);
    assert.match(html, /@change="toggleSkillsMarketSelection\(skill\.name\)"/);
    assert.match(styles, /\.skills-market-selection-bar\s*\{[^}]*display:\s*flex;/);
    assert.match(styles, /\.skills-flow-header > \.skills-flow-actions\s*\{[^}]*flex-wrap:\s*nowrap;/);
});

test('skill market export reads only the tab selection', async () => {
    const requests = [];
    const methods = createSkillsMethods({
        api: async (action, params) => {
            requests.push({ action, params });
            return { fileName: 'codex-skills.zip', downloadPath: '/download/token', exported: [{ name: 'alpha' }], failed: [] };
        }
    });
    const context = {
        skillsTargetApp: 'codex',
        skillsMarketSelectedNames: ['alpha'],
        skillsSelectedNames: ['other'],
        skillsExporting: false,
        skillsBackingUp: false,
        skillsDeleting: false,
        skillsZipImporting: false,
        skillsImporting: false,
        showMessage() {},
        document: {
            createElement: () => ({ click() {}, style: {} }),
            body: { appendChild() {}, removeChild() {} }
        }
    };

    await methods.exportMarketSelectedSkills.call({
        ...context,
        exportSkillSelection: methods.exportSkillSelection
    });
    assert.deepStrictEqual(requests[0].params.names, ['alpha']);
    assert.strictEqual(context.skillsExporting, false);
});

const runBackupFixture = (body) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'skills-restore-test-'));
    try {
        return JSON.parse(execFileSync(process.execPath, ['-e', `
            const assert = require('node:assert/strict');
            const fs = require('node:fs');
            const path = require('node:path');
            const { archiveFolder } = require('zip-lib');
            const { resolveDownloadArtifact } = require('./lib/download-artifacts.js');
            const { backupSkills, importSkillsFromZipFile, listSkills } = require('./cli/skills.js');
            const home = process.env.HOME;
            const source = path.join(process.env.CODEX_HOME, 'skills');
            const target = path.join(process.env.CLAUDE_HOME, 'skills');
            const pi = path.join(process.env.PI_CODING_AGENT_DIR, 'skills');
            const restore = (zipPath, targetApp = 'claude') => importSkillsFromZipFile(zipPath, {
                restoreBackup: true, targetApp, tempDir: fs.mkdtempSync(path.join(home, 'upload-'))
            });
            (async () => { ${body} })().then(() => console.log('true'), error => {
                console.error(error); process.exitCode = 1;
            });
        `], {
            encoding: 'utf8', timeout: 10000,
            env: { ...process.env, HOME: home, TMPDIR: home, CODEX_HOME: path.join(home, 'codex'),
                CLAUDE_HOME: path.join(home, 'claude'), PI_CODING_AGENT_DIR: path.join(home, 'pi') }
        }).trim());
    } finally {
        fs.rmSync(home, { recursive: true, force: true });
    }
};

test('backup round trip restores attachments, empty and incomplete directories without replacing entries', () => {
    assert.strictEqual(runBackupFixture(`
        fs.mkdirSync(path.join(source, 'alpha', 'assets'), { recursive: true });
        fs.mkdirSync(path.join(source, 'incomplete'), { recursive: true });
        fs.mkdirSync(path.join(source, 'empty'), { recursive: true });
        fs.writeFileSync(path.join(source, 'alpha', 'SKILL.md'), '# alpha');
        fs.writeFileSync(path.join(source, 'alpha', 'assets', 'sample.bin'), Buffer.from([0, 255]));
        fs.writeFileSync(path.join(source, 'incomplete', 'notes.txt'), 'notes');
        const exported = await backupSkills({ targetApp: 'codex' });
        assert.ifError(exported.error);
        assert.equal(exported.restoreWarning, undefined);
        const { filePath } = resolveDownloadArtifact(exported.downloadPath.split('/').pop());
        const result = await restore(filePath);
        assert.deepEqual(result.imported.map(item => item.name).sort(), ['alpha', 'empty', 'incomplete']);
        assert.deepEqual(result.skipped, []);
        assert.deepEqual(result.failed, []);
        assert.equal(result.targetApp, 'claude');
        assert.deepEqual(fs.readFileSync(path.join(target, 'alpha', 'assets', 'sample.bin')), Buffer.from([0, 255]));
        assert.equal(fs.readFileSync(path.join(target, 'incomplete', 'notes.txt'), 'utf8'), 'notes');
        assert.deepEqual(fs.readdirSync(path.join(target, 'empty')), []);
        assert.equal(listSkills({ targetApp: 'claude' }).items.find(item => item.name === 'incomplete').hasSkillFile, false);
        assert.equal(fs.existsSync(pi), false);
        fs.writeFileSync(path.join(target, 'alpha', 'SKILL.md'), '# keep local');
        const retry = await restore(filePath);
        assert.equal(retry.imported.length, 0);
        assert.equal(retry.skipped.length, 3);
        assert.equal(retry.failed.length, 0);
        assert.equal(fs.readFileSync(path.join(target, 'alpha', 'SKILL.md'), 'utf8'), '# keep local');
        assert.equal(fs.readFileSync(path.join(source, 'alpha', 'SKILL.md'), 'utf8'), '# alpha');
    `), true);
});

test('v1 restore ignores source paths and unlisted directories and rejects invalid manifests before writing', () => {
    assert.strictEqual(runBackupFixture(`
        const stage = path.join(home, 'stage');
        fs.mkdirSync(path.join(stage, 'notes'), { recursive: true });
        fs.mkdirSync(path.join(stage, 'unlisted'));
        fs.writeFileSync(path.join(stage, 'unlisted', 'SKILL.md'), '# unlisted');
        fs.writeFileSync(path.join(stage, 'notes', 'readme.txt'), 'notes');
        const notes = { name: 'notes', hasSkillFile: false, path: source };
        const manifest = { format: 'codexmate-skills-backup', version: 1, targetApp: 'codex', root: source, skills: [notes] };
        const zipPath = path.join(home, 'legacy.zip');
        async function pack(value) {
            fs.writeFileSync(path.join(stage, 'codexmate-skills-backup.json'), JSON.stringify(value));
            await archiveFolder(stage, zipPath);
        }
        for (const invalid of [{ ...manifest, version: 2 }, { ...manifest, skills: [notes, notes] },
            { ...manifest, skills: [notes, { name: 'missing', hasSkillFile: false }] }]) {
            await pack(invalid);
            const result = await restore(zipPath, 'pi');
            assert.equal(result.backupError, 'invalid');
            assert.equal(fs.existsSync(pi), false);
        }
        await pack(manifest);
        const result = await restore(zipPath, 'pi');
        assert.equal(result.targetApp, 'pi');
        assert.deepEqual(fs.readdirSync(pi), ['notes']);
        assert.equal(fs.readFileSync(path.join(pi, 'notes', 'readme.txt'), 'utf8'), 'notes');
        assert.equal(fs.existsSync(source), false);
        assert.equal(fs.existsSync(target), false);
    `), true);
});

test('backup limits keep the export downloadable but reject restore before creating the target', () => {
    assert.strictEqual(runBackupFixture(`
        const tooLarge = path.join(home, 'too-large.zip');
        fs.closeSync(fs.openSync(tooLarge, 'w'));
        fs.truncateSync(tooLarge, 20 * 1024 * 1024 + 1);
        assert.equal((await restore(tooLarge)).backupError, 'tooLarge');
        assert.equal(fs.existsSync(target), false);
        const entries = path.join(source, 'many');
        fs.mkdirSync(entries, { recursive: true });
        for (let i = 0; i < 2000; i++) fs.writeFileSync(path.join(entries, String(i)), '');
        const exported = await backupSkills({ targetApp: 'codex' });
        assert.ifError(exported.error);
        assert.ok(exported.restoreWarning);
        const { filePath } = resolveDownloadArtifact(exported.downloadPath.split('/').pop());
        assert.ok(fs.statSync(filePath).size > 0);
        assert.match((await restore(filePath)).error, /2000/);
        assert.equal(fs.existsSync(target), false);
    `), true);
});
