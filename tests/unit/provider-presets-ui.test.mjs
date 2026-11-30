import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createOpenclawCoreMethods } from '../../web-ui/modules/app.methods.openclaw-core.mjs';
import { createOpenclawEditingMethods } from '../../web-ui/modules/app.methods.openclaw-editing.mjs';
import { createOpenclawPersistMethods } from '../../web-ui/modules/app.methods.openclaw-persist.mjs';
import { createOpencodeConfigMethods } from '../../web-ui/modules/app.methods.opencode-config.mjs';
import { DICT } from '../../web-ui/modules/i18n.dict.mjs';

const require = createRequire(import.meta.url);
const JSON5 = require('json5');
const translate = key => key;

test('OpenClaw preset is draft-only, rejects collisions, and saves without switching profiles', async () => {
    const prefs = [];
    const calls = [];
    const config = {
        models: { mode: 'merge', providers: { old: { baseUrl: 'https://example.test/v1', models: [{ id: 'first' }] } } },
        agents: { defaults: { model: { primary: 'old/first', fallbacks: ['old/second'] } } },
        plugins: { unrelated: true }
    };
    const original = JSON.stringify(config);
    const vm = {
        ...createOpenclawCoreMethods(),
        ...createOpenclawEditingMethods(),
        ...createOpenclawPersistMethods({ api: async action => calls.push(action) }),
        openclawEditing: { name: 'new profile', content: original },
        openclawConfigs: { active: { content: original } },
        currentOpenclawConfig: 'active',
        openclawValidation: {},
        t: translate,
        isToolConfigWriteAllowed: () => true,
        persistWebUiPreferences: value => prefs.push(structuredClone(value)),
        showMessage() {}
    };
    vm.fillOpenclawProviderPreset();
    assert.equal(vm.openclawQuick.modelId, 'gpt-5.4-mini');
    assert.equal(vm.openclawEditing.content, original);
    vm.closeOpenclawConfigModal();
    assert.equal(vm.openclawEditing.content, '');
    assert.deepEqual([prefs, calls], [[], []]);

    vm.openclawEditing = { name: 'new profile', content: original };
    vm.fillOpenclawProviderPreset();
    vm.applyOpenclawQuickToText();
    const content = vm.openclawEditing.content;
    const next = JSON.parse(content);
    const added = next.models.providers['openai-api'];
    assert.equal(added.api, 'openai-responses');
    assert.equal(added.baseUrl, 'https://api.openai.com/v1');
    assert.equal(added.models[0].id, 'gpt-5.4-mini');
    const quick = vm.openclawQuick;
    vm.fillOpenclawProviderPreset();
    assert.equal(vm.openclawQuick, quick);
    delete next.models.providers['openai-api'];
    assert.deepEqual(next, config);
    await vm.saveOpenclawConfig();
    assert.equal(vm.currentOpenclawConfig, 'active');
    assert.deepEqual(prefs, [{ openclawConfigs: { active: { content: original }, 'new profile': { content } } }]);
    assert.deepEqual(calls, []);
});

test('OpenCode preset handles JSONC drafts, invalid structures and both kinds of duplicates', () => {
    const previousParser = globalThis.JSON5;
    globalThis.JSON5 = JSON5;
    const vm = {
        ...createOpencodeConfigMethods({ api: () => assert.fail('Draft insertion must not call an API') }),
        opencodeProviders: [],
        errors: [],
        t: translate,
        isToolConfigWriteAllowed: () => true,
        showMessage(message) { this.errors.push(message); }
    };
    try {
        for (const invalid of ['{ broken', '[]', '{ provider: [] }']) {
            vm.opencodeContent = invalid;
            vm.insertOpencodeProviderPreset();
            assert.equal(vm.opencodeContent, invalid);
        }
        const jsonc = '{ /* preserve fields */ model: "old/model", provider: { old: { name: "old" } }, }';
        vm.opencodeContent = jsonc;
        vm.opencodeProviders = [{ name: 'deepseek-api', source: 'codexmate' }];
        vm.insertOpencodeProviderPreset();
        assert.equal(vm.opencodeContent, jsonc);
        vm.opencodeProviders = [];
        vm.insertOpencodeProviderPreset();
        const draft = vm.opencodeContent;
        const config = JSON.parse(draft);
        assert.equal(config.provider['deepseek-api'].options.apiKey, '{env:DEEPSEEK_API_KEY}');
        delete config.provider['deepseek-api'];
        assert.deepEqual(config, JSON5.parse(jsonc));
        vm.insertOpencodeProviderPreset();
        assert.equal(vm.opencodeContent, draft);
        assert.equal(vm.errors.length, 5);
    } finally {
        globalThis.JSON5 = previousParser;
    }
});

test('preset controls define their new translation keys in every shipping locale', () => {
    const keys = ['config.providerTemplate.direct', 'config.providerTemplate.bridge', 'config.providerTemplate.fillDraft',
        'config.providerTemplate.duplicate', 'opencode.preset.hint', 'opencode.preset.invalidProviders',
        'pi.picker.searchPlaceholder', 'pi.picker.empty', 'toast.operation.success', 'common.save'];
    for (const [locale, entries] of Object.entries(DICT)) {
        for (const key of keys) assert.ok(entries[key], `${locale} missing ${key}`);
    }
});
