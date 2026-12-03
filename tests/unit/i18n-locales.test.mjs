import assert from 'assert';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { DICT } from '../../web-ui/modules/i18n.dict.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..', '..');
const localeDir = path.join(repoRoot, 'tools', 'i18n', 'locales');
const { buildWebLocales } = await import('../../tools/dev/generate-web-locales.mjs');
const expectedLocales = ['zh', 'zh-tw', 'en', 'ja', 'vi'];

function placeholders(value) {
    return [...String(value).matchAll(/\{(\w+)\}/g)]
        .map(match => match[1])
        .sort();
}

function readLocaleSource(code) {
    return fs.readFileSync(path.join(localeDir, `${code}.mjs`), 'utf8');
}

function localeSourceKeys(code) {
    return [...readLocaleSource(code).matchAll(/^\s*(?:'([^']+)'|("(?:[^"\\]|\\.)*"))\s*:/gm)]
        .map(([, singleQuoted, doubleQuoted]) => singleQuoted ?? JSON.parse(doubleQuoted));
}

function makeT(lang) {
    return (key, params = null) => {
        const table = DICT[lang] || DICT.zh;
        const raw = (table && table[key]) || (DICT.en && DICT.en[key]) || (DICT.zh && DICT.zh[key]) || key;
        if (!params || typeof params !== 'object') return raw;
        return String(raw).replace(/\{(\w+)\}/g, (_, name) => {
            const value = params[name];
            return value === undefined || value === null ? '' : String(value);
        });
    };
}

test('i18n dictionaries are split into locale modules', () => {
    const localeFiles = fs.readdirSync(localeDir)
        .filter(name => name.endsWith('.mjs'))
        .sort();
    assert.deepStrictEqual(localeFiles, expectedLocales.map(code => `${code}.mjs`).sort());
    assert.deepStrictEqual(Object.keys(DICT).sort(), [...expectedLocales].sort());

    const aggregator = fs.readFileSync(path.join(repoRoot, 'web-ui', 'modules', 'i18n.dict.mjs'), 'utf8');
    assert(aggregator.length < 1200, 'i18n.dict.mjs should stay as a small locale aggregator');
    for (const code of expectedLocales) {
        assert(aggregator.includes(`./i18n/locales/${code}.mjs`), `aggregator should import ${code}.mjs`);
        assert(DICT[code] && typeof DICT[code] === 'object', `${code} dictionary should be available`);
    }
});

test('locale source files do not declare duplicate keys', () => {
    for (const code of expectedLocales) {
        const seen = new Set();
        const duplicates = new Set();
        for (const key of localeSourceKeys(code)) {
            if (seen.has(key)) {
                duplicates.add(key);
            }
            seen.add(key);
        }
        assert.deepStrictEqual([...duplicates].sort(), [], `${code} locale should not contain duplicate keys`);
    }
});

test('partial locale overrides only known keys and preserves placeholders', () => {
    const fallback = DICT.zh;
    for (const [key, value] of Object.entries(DICT.vi)) {
        assert(Object.prototype.hasOwnProperty.call(fallback, key), `vi should not define unknown key: ${key}`);
        assert.deepStrictEqual(
            placeholders(value),
            placeholders(fallback[key]),
            `vi placeholder mismatch for key: ${key}`
        );
    }
});

test('Japanese orchestration template copy stays localized', () => {
    const staleChineseCopy = [
        '输出统一结论',
        '避免重复描述',
        '继续处理新增 review 评论',
        '最后更新 PR 摘要',
        '用 Workflow 跑一组固定检查并整理结果'
    ];
    const templateCopy = [
        DICT.ja['orchestration.templates.reviewFix.notes'],
        DICT.ja['orchestration.templates.reviewFix.followUps'],
        DICT.ja['orchestration.templates.planOnly.notes'],
        DICT.ja['orchestration.templates.workflowBatch.notes']
    ].join('\n');
    for (const phrase of staleChineseCopy) {
        assert(!templateCopy.includes(phrase), `Japanese template copy should not include stale Chinese phrase: ${phrase}`);
    }
});

test('provider cache, prompt sidebar, and local Web preference settings are localized in every locale', () => {
    const keys = [
        'side.prompts.meta',
        'side.prompts.presets',
        'side.prompts.presets.meta',
        'prompts.presets.addCurrent',
        'prompts.presets.defaultName.project',
        'prompts.presets.confirm.addCurrentTitle',
        'prompts.presets.confirm.addCurrentMessage',
        'prompts.presets.toast.pasted',
        'prompts.presets.selectPlaceholder',
        'announcement.providerCache.open',
        'announcement.project.eyebrow',
        'announcement.project.title',
        'announcement.project.subtitle',
        'announcement.project.closeAria',
        'announcement.project.primaryAction',
        'announcement.project.features.aria',
        'announcement.project.feature.config.title',
        'announcement.project.feature.config.meta',
        'announcement.project.feature.sessions.title',
        'announcement.project.feature.sessions.meta',
        'announcement.project.feature.usage.title',
        'announcement.project.feature.usage.meta',
        'announcement.project.feature.tasks.title',
        'announcement.project.feature.tasks.meta',
        'announcement.project.feature.skills.title',
        'announcement.project.feature.skills.meta',
        'announcement.project.feature.data.title',
        'announcement.project.feature.data.meta',
        'announcement.project.status.aria',
        'announcement.project.status.provider',
        'announcement.project.status.model',
        'announcement.project.status.cacheFiles',
        'announcement.project.cache.title',
        'announcement.project.cache.meta',
        'announcement.project.cache.files',
        'announcement.project.cache.providers',
        'announcement.project.cache.groups',
        'announcement.project.cache.groupList',
        'announcement.project.cache.groupSummary',
        'announcement.project.cache.sync',
        'announcement.project.cache.refresh',
        'announcement.project.cache.details',
        'settings.sharePrefix.title',
        'settings.sharePrefix.meta',
        'settings.sharePrefix.label',
        'settings.sharePrefix.hint',
        'settings.providerCache.title',
        'settings.providerCache.meta',
        'settings.providerCache.open',
        'settings.providerCache.sync',
        'settings.providerCache.syncing',
        'settings.providerCache.loading',
        'settings.providerCache.hint',
        'settings.trashConfig.title',
        'settings.trashConfig.meta',
        'modal.providerCache.title',
        'modal.providerCache.root',
        'modal.providerCache.refresh',
        'modal.providerCache.refreshing',
        'modal.providerCache.sync',
        'modal.providerCache.syncing',
        'modal.providerCache.syncSucceeded',
        'modal.providerCache.syncFailed',
        'modal.providerCache.noSyncableProviders',
        'modal.providerCache.loading',
        'modal.providerCache.loadedAt',
        'modal.providerCache.groupMeta',
        'modal.providerCache.empty',
        'modal.providerCache.providerCount',
        'modal.providerCache.rawJsonOnly',
        'modal.providerCache.tooLarge',
        'modal.providerCache.parseFailed',
        'modal.providerCache.rawJson',
        'modal.providerCache.errorDetails',
        'modal.providerCache.loadFailed'
    ];
    for (const code of expectedLocales) {
        for (const key of keys) {
            assert.strictEqual(typeof DICT[code][key], 'string', `${code} should define ${key}`);
            assert(DICT[code][key].trim(), `${code} ${key} should not be empty`);
        }
        assert(
            !/localStorage|browser local|stored in the browser|浏览器本地|瀏覽器本地|ブラウザローカル/i.test(DICT[code]['settings.sharePrefix.hint']),
            `${code} share prefix hint should describe backend preferences persistence, not browser-only storage`
        );
        assert(
            DICT[code]['settings.sharePrefix.hint'].includes('~/.codexmate/preferences.json'),
            `${code} share prefix hint should mention ~/.codexmate/preferences.json`
        );
    }
});


test('config side navigation meta labels are localized instead of stale English copy', () => {
    const keys = [
        'side.config.codex.meta',
        'side.config.claude.meta',
        'side.config.openclaw.meta',
        'side.config.opencode.meta',
        'side.config.kilocode.meta',
        'side.config.pi.meta'
    ];
    for (const code of ['zh', 'zh-tw', 'ja', 'vi']) {
        for (const key of keys) {
            assert.strictEqual(typeof DICT[code][key], 'string', `${code} should define ${key}`);
            assert(DICT[code][key].trim(), `${code} ${key} should not be empty`);
            assert.notStrictEqual(DICT[code][key], DICT.en[key], `${code} ${key} should not reuse the English label`);
        }
    }
});

// task orchestration chat composer copy removed in ee55bb3d
test("task orchestration chat composer copy is localized in every locale [skipped: ee55bb3d]", function() {});
/*
    const keys = [
        'orchestration.chat.input.label',
        'orchestration.chat.input.placeholder',
        'orchestration.chat.input.hint',
        'orchestration.chat.context.aria',
        'orchestration.chat.context.workspace.auto',
        'orchestration.chat.context.workspace.value',
        'orchestration.chat.context.thread.auto',
        'orchestration.chat.context.thread.value',
        'orchestration.chat.thread.aria',
        'orchestration.chat.input.send',
        'orchestration.chat.input.firstHint',
        'orchestration.chat.input.sequenceHint',
        'orchestration.chat.assistant.contextLabel',
        'orchestration.chat.assistant.contextFallback',
        'orchestration.chat.assistant.readyLabel',
        'orchestration.chat.assistant.empty',
        'orchestration.chat.assistant.planLabel',
        'orchestration.chat.assistant.planSummary',
        'orchestration.chat.assistant.sequenceReady',
        'orchestration.chat.assistant.singleReady',
        'orchestration.chat.user.step',
        'orchestration.chat.meta.thread',
        'orchestration.chat.meta.workspace',
        'orchestration.chat.meta.order',
        'orchestration.chat.meta.first',
        'orchestration.chat.meta.afterPrevious',
        'orchestration.chat.meta.contextKept',
        'orchestration.chat.meta.previewNext'
    ];
    for (const code of expectedLocales) {
        for (const key of keys) {
            assert.strictEqual(typeof DICT[code][key], 'string', `${code} should define ${key}`);
            assert(DICT[code][key].trim(), `${code} ${key} should not be empty`);
            assert.deepStrictEqual(
                placeholders(DICT[code][key]),
                placeholders(DICT.zh[key]),
                `${code} placeholder mismatch for key: ${key}`
            );
        }
    }
});
*/


test('plugins catalog metadata is localized from i18n dictionaries', async () => {
    const { createPromptTemplatesComputed } = await import('../../plugins/prompt-templates/computed.mjs');
    const computed = createPromptTemplatesComputed();
    const catalog = computed.pluginsCatalog.call({ t: makeT('ja') });
    assert(catalog.length > 0, 'plugins catalog should not be empty');
    const promptTemplates = catalog.find((item) => item && item.id === 'prompt-templates');
    assert(promptTemplates, 'prompt templates plugin should be listed');
    assert.strictEqual(promptTemplates.title, DICT.ja['plugins.catalog.promptTemplates.title']);
    assert.strictEqual(promptTemplates.description, DICT.ja['plugins.catalog.promptTemplates.description']);
    assert.strictEqual(promptTemplates.statusLabel, DICT.ja['plugins.status.standard']);
});

test('builtin prompt templates re-localize when language changes', async () => {
    const { createPromptTemplatesComputed } = await import('../../plugins/prompt-templates/computed.mjs');
    const computed = createPromptTemplatesComputed();
    const rawBuiltin = [{
        id: 'builtin_comment_polish',
        name: '代码注释润色',
        description: '轻微收敛以下代码注释 {{code}}',
        template: '轻微收敛以下代码注释\n\n{{code}}',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        isBuiltin: true
    }];
    const viList = computed.promptTemplatesList.call({ promptTemplatesListRaw: rawBuiltin, t: makeT('vi') });
    assert.strictEqual(viList[0].name, DICT.vi['plugins.builtin.commentPolish.name']);
    assert.strictEqual(viList[0].description, DICT.vi['plugins.builtin.commentPolish.desc']);
    assert(viList[0].template.includes(DICT.vi['plugins.builtin.commentPolish.line1']));
    assert(!viList[0].template.includes('轻微收敛以下代码注释'), 'Vietnamese builtin template should not keep stale Chinese copy');

    const jaDraft = computed.promptTemplateDraft.call({ promptTemplateDraftRaw: rawBuiltin[0], t: makeT('ja') });
    assert.strictEqual(jaDraft.name, DICT.ja['plugins.builtin.commentPolish.name']);
    assert(jaDraft.template.includes(DICT.ja['plugins.builtin.commentPolish.line1']));
});

test('zh-tw has same keys as zh', () => {
    const zhKeys = Object.keys(DICT.zh).sort();
    const twKeys = Object.keys(DICT['zh-tw']).sort();
    assert.deepStrictEqual(twKeys, zhKeys, 'zh-tw must define exactly the same keys as zh');
});

test('zh-tw preserves placeholders from zh', () => {
    for (const [key, value] of Object.entries(DICT['zh-tw'])) {
        const zhValue = DICT.zh[key];
        assert.deepStrictEqual(
            placeholders(value),
            placeholders(zhValue),
            `zh-tw placeholder mismatch for key: ${key}`
        );
    }
});

test('zh-tw uses traditional Chinese characters', () => {
    const tw = DICT['zh-tw'];
    assert.strictEqual(tw['common.copy'], '複製');
    assert.strictEqual(tw['common.edit'], '編輯');
    assert.strictEqual(tw['common.delete'], '刪除');
    assert.strictEqual(tw['common.loading'], '載入中...');
    assert.strictEqual(tw['common.export'], '匯出');
    assert.strictEqual(tw['common.import'], '匯入');
    assert.strictEqual(tw['common.refresh'], '重新整理');
    assert.strictEqual(tw['common.save'], '保存');
    assert.strictEqual(tw['common.uninstall'], '解除安裝');
    assert.strictEqual(tw['settings.language.title'], '語言');
    assert.strictEqual(tw['lang.zh-tw'], '繁體中文');
});

test('zh-tw fallback resolves through zh before en', () => {
    const table = DICT['zh-tw'] || DICT.zh;
    const fallbackZh = DICT.zh;
    const fallbackEn = DICT.en;
    // Simulate the i18n.mjs t() fallback chain
    const tFallback = (key) => {
        return (table && table[key]) || (fallbackZh && fallbackZh[key]) || (fallbackEn && fallbackEn[key]) || key;
    };
    // For keys present in zh-tw, it should use zh-tw value (which differs from zh for UI terms)
    assert.strictEqual(tFallback('common.copy'), DICT['zh-tw']['common.copy']);
    // For a hypothetical missing key, it would fall back to zh then en
    assert.strictEqual(tFallback('nonexistent.key.xyz'), 'nonexistent.key.xyz');
});

test('all locale key sets stay aligned across the five supported languages', () => {
    const baselineKeys = Object.keys(DICT.zh).sort();
    const baselineKeySet = new Set(baselineKeys);
    // ja keeps a legacy unused key not present in other locales
    const allowedExtraKeys = Object.freeze({
        ja: new Set(['sessions.preview.openStandalone'])
    });
    for (const code of expectedLocales) {
        const localeKeys = Object.keys(DICT[code]);
        const missingFromLocale = baselineKeys.filter((key) => !Object.prototype.hasOwnProperty.call(DICT[code], key));
        const extraInLocale = localeKeys.filter((key) => !baselineKeySet.has(key));
        const allowedExtra = allowedExtraKeys[code] || new Set();
        const unexpectedExtra = extraInLocale.filter((key) => !allowedExtra.has(key));
        assert.deepStrictEqual(missingFromLocale, [], `${code} must define every key present in zh baseline`);
        assert.deepStrictEqual(unexpectedExtra, [], `${code} defines keys beyond zh baseline (${extraInLocale.join(', ')})`);
    }
});

test('every t() key referenced by templates and app modules exists in all locales', () => {
    const partialDir = path.join(repoRoot, 'web-ui', 'partials');
    const moduleDir = path.join(repoRoot, 'web-ui', 'modules');
    const referenceKeyPattern = /\bt\('([a-zA-Z0-9]+\.[a-zA-Z0-9_.]+)'(?:\s*,\s*\{[^}]*\})?\)/g;
    const referencedKeys = new Set();
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) { walk(full); continue; }
            if (!/\.(?:html|mjs|js)$/.test(entry.name)) continue;
            const content = fs.readFileSync(full, 'utf8');
            let match;
            while ((match = referenceKeyPattern.exec(content)) !== null) {
                referencedKeys.add(match[1]);
            }
        }
    };
    walk(partialDir);
    walk(moduleDir);
    for (const key of referencedKeys) {
        for (const code of expectedLocales) {
            assert.strictEqual(
                typeof DICT[code][key],
                'string',
                `${code} should define referenced key: ${key}`
            );
        }
    }
});

test('automated workflow UI has complete locale coverage and no fixed Chinese labels', () => {
    const keys = Object.keys(DICT.zh).filter(key => key.startsWith('workflow.')).sort();
    assert.strictEqual(keys.length, 31);
    for (const code of expectedLocales) {
        assert.deepStrictEqual(Object.keys(DICT[code]).filter(key => key.startsWith('workflow.')).sort(), keys);
        for (const key of keys) assert(DICT[code][key].trim(), `${code}: ${key}`);
    }
    const html = fs.readFileSync(path.join(repoRoot, 'web-ui/partials/index/panel-dashboard.html'), 'utf8');
    const panel = html.slice(html.indexOf('<section'), html.indexOf('</section>'));
    assert(!/[\u3400-\u9fff]/u.test(panel), 'workflow UI labels must use translation keys');
    for (const [, key] of panel.matchAll(/t\('([^']+)'\)/g)) {
        for (const code of expectedLocales) assert.strictEqual(typeof DICT[code][key], 'string');
    }
    assert(panel.includes('@submit.prevent="submitWorkflowRun"'));
    assert(panel.includes("controlWorkflowRun(run, 'resume')"));
    assert(panel.includes("controlWorkflowRun(run, 'cancel')"));
});

test('workflow status and validation translate while preserving submission authorization', async () => {
    const { createWorkflowMethods } = await import('../../web-ui/modules/app.methods.workflows.mjs');
    for (const code of expectedLocales) {
        const calls = [];
        const methods = createWorkflowMethods({ api: async (action, params) => {
            calls.push({ action, params });
            return action === 'workflow-list' ? { workflows: [] } : action === 'workflow-active-runs' ? { runs: [] } : { ok: true };
        } });
        const vm = { t: makeT(code), workflowInput: '{invalid', workflowId: 'diagnose-config', workflowAllowWrite: true };
        for (const [key, method] of Object.entries(methods)) vm[key] = method.bind(vm);
        for (const status of ['queued', 'running', 'waiting', 'completed', 'failed', 'cancelling', 'cancelled']) {
            assert.strictEqual(vm.workflowStatusLabel(status), DICT[code][`workflow.status.${status}`]);
        }
        assert.strictEqual(vm.workflowStatusLabel('custom'), 'custom');
        await vm.submitWorkflowRun();
        assert.strictEqual(vm.workflowError, DICT[code]['workflow.invalidJson']);
        assert.strictEqual(vm.workflowBusy, false);
        assert.strictEqual(calls.length, 0);
        vm.workflowInput = '{"goal":"keep input"}';
        await vm.submitWorkflowRun();
        assert.deepStrictEqual(calls[0], { action: 'workflow-submit', params: { id: 'diagnose-config', input: { goal: 'keep input' }, allowWrite: true } });
        await vm.controlWorkflowRun({ id: 'run-1' }, 'resume');
        assert.deepStrictEqual(calls[3], { action: 'workflow-resume', params: { runId: 'run-1', input: { goal: 'keep input' }, allowWrite: true } });
    }
});

test('generated web locales preserve every translation and enumeration order', async () => {
    for (const code of expectedLocales) {
        const source = await import(`../../tools/i18n/locales/${code}.mjs`);
        const [dictionary] = Object.values(source);
        assert.deepStrictEqual(Object.entries(DICT[code]), Object.entries(dictionary), code);
        assert(Object.isFrozen(DICT[code]), code);
    }
    for (const [file, expected] of buildWebLocales()) {
        const generated = fs.readFileSync(path.join(repoRoot, 'web-ui', 'modules', 'i18n', 'locales', file), 'utf8');
        assert.strictEqual(generated.replace(/\r\n/g, '\n'), expected, `regenerate ${file}`);
    }
});
