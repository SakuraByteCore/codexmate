import test from 'node:test';
import assert from 'node:assert/strict';
import { cliFunctions, cliUtils, toml, startupContext, codexContext, deferred, providerContext } from './helpers/codex-interactions.mjs';

const template = 'model_provider="alpha"\nmodel="alpha-model"\n[model_providers.alpha]\nbase_url="https://alpha.test/v1"\n';

test('F01 service tier fast standard fast survives save and reload', async () => {
    const { applyServiceTierToTemplate } = cliFunctions(['applyServiceTierToTemplate']);
    let content = template;
    for (const tier of ['fast', 'standard', 'fast']) {
        content = applyServiceTierToTemplate(content, tier);
        const parsed = toml.parse(content);
        const context = startupContext({ provider: 'alpha', model: 'alpha-model', serviceTier: parsed.service_tier || '' });
        assert.equal(await context.loadAll(), true);
        assert.equal(context.serviceTier, tier);
        if (tier === 'standard') assert.equal(parsed.service_tier, undefined);
    }
});

test('F02 all reasoning options survive save and reload', async () => {
    const { applyReasoningEffortToTemplate } = cliFunctions(['applyReasoningEffortToTemplate']);
    let content = template;
    for (const effort of ['high', 'low', 'medium', 'xhigh']) {
        content = applyReasoningEffortToTemplate(content, effort);
        const parsed = toml.parse(content);
        const context = startupContext({ provider: 'alpha', model: 'alpha-model', modelReasoningEffort: parsed.model_reasoning_effort || '' });
        assert.equal(await context.loadAll(), true);
        assert.equal(context.modelReasoningEffort, effort);
    }
});

for (const outcome of [{ canceled: true, success: false }, { error: 'apply rejected' }]) {
    test(`F03 provider switch restores selection on ${outcome.canceled ? 'cancel' : 'error'}`, async () => {
        const context = codexContext(async action => action === 'get-config-template' ? { template: 'beta' } : outcome);
        const original = { provider: context.currentProvider, model: context.currentModel, models: [...context.models], memories: { ...context.currentModels } };
        await context.switchProvider('beta');
        assert.equal(context.currentProvider, original.provider);
        assert.equal(context.currentModel, original.model);
        assert.deepEqual(context.models, original.models);
        assert.deepEqual(context.currentModels, original.memories);
        assert.equal(context.providerSwitchInProgress, false);
        assert.equal(context.providerSwitchDisplayTarget, '');
    });
}

test('F04 pending model snapshot survives the previous apply refresh', async () => {
    const gate = deferred();
    const writes = [];
    let persisted = 'alpha-model';
    const context = codexContext(async (action, params) => {
        if (action === 'get-config-template') return { template: JSON.stringify(params) };
        const selection = JSON.parse(params.template);
        writes.push(selection);
        if (writes.length === 1) await gate.promise;
        persisted = selection.model;
        return { success: true };
    });
    context.loadAll = async () => { context.currentModel = persisted; context.currentModels = { alpha: persisted }; return true; };
    context.currentModel = 'first';
    const first = context.onModelChange();
    await new Promise(resolve => setImmediate(resolve));
    context.currentModel = 'second';
    context.serviceTier = 'standard';
    await context.onModelChange();
    gate.resolve();
    await first;
    assert.deepEqual(writes.map(item => item.model), ['first', 'second']);
    assert.equal(writes[1].serviceTier, 'standard');
    assert.equal(context.currentModel, 'second');
    assert.equal(context.currentModels.alpha, 'second');
});

test('F05 switching away from Codex does not abandon the Codex selection', async () => {
    const models = deferred();
    const writes = [];
    const context = codexContext(async (action, params) => {
        if (action === 'get-config-template') return { template: JSON.stringify(params) };
        writes.push(JSON.parse(params.template));
        return { success: true };
    });
    context.loadModelsForProvider = () => models.promise;
    const switching = context.switchProvider('beta');
    await new Promise(resolve => setImmediate(resolve));
    context.configMode = 'claude';
    models.resolve();
    await switching;
    assert.equal(writes.length, 1);
    assert.equal(writes[0].provider, 'beta');
    assert.equal(context.configMode, 'claude');
});

test('F06 slow models do not block switches or overwrite newer selections', async () => {
    const models = deferred();
    const context = codexContext(async action => action === 'get-config-template' ? { template: 'ok' } : { success: true });
    context.loadModelsForProvider = name => name === 'beta' ? models.promise : Promise.resolve();
    let finished = false;
    const first = context.switchProvider('beta').then(() => { finished = true; });
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(finished, true);
    await context.switchProvider('gamma');
    context.currentModel = 'user-model';
    models.resolve();
    await first;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(context.currentProvider, 'gamma');
    assert.equal(context.currentModel, 'user-model');
});

test('F07 local cannot be selected through provider methods', async () => {
    const context = codexContext();
    await context.quickSwitchProvider('local');
    assert.equal(context.currentProvider, 'alpha');
    await context.switchProvider('local');
    assert.equal(context.currentProvider, 'alpha');
    assert.equal(context.providerSwitchDisplayTarget, '');
});

test('F09 edited key is sent when loading the original key fails', async () => {
    let payload;
    const context = providerContext(async (action, params) => {
        if (action === 'get-provider-key') return { error: 'read failed' };
        payload = params;
        return { success: true };
    });
    await context.openEditModal(context.providersList[0]);
    context.editingProvider.key = 'SYNTHETIC_NEW_KEY';
    await context.updateProvider();
    assert.equal(payload.key, 'SYNTHETIC_NEW_KEY');
});

test('F09 an untouched masked key is never sent after load failure', async () => {
    let payload;
    const context = providerContext(async (action, params) => {
        if (action === 'get-provider-key') return { error: 'read failed' };
        payload = params;
        return { success: true };
    });
    await context.openEditModal(context.providersList[0]);
    await context.updateProvider();
    assert.equal(Object.hasOwn(payload, 'key'), false);
});

test('F10 a delayed upstream URL does not replace a user edit', async () => {
    const upstream = deferred();
    const context = providerContext(async action => action === 'get-provider-key' ? { key: '' } : upstream.promise);
    const provider = { name: 'alpha', url: 'http://127.0.0.1/bridge/openai/alpha/v1', codexmate_bridge: 'openai' };
    const opening = context.openEditModal(provider);
    await new Promise(resolve => setImmediate(resolve));
    context.editingProvider.url = 'https://user-edit.test/v1';
    upstream.resolve({ baseUrl: 'https://saved.test/v1' });
    await opening;
    assert.equal(context.editingProvider.url, 'https://user-edit.test/v1');
});

test('F11 the editor sends an explicit false transform selection', async () => {
    let payload;
    const context = providerContext(async (action, params) => { payload = params; return { success: true }; });
    context.editingProvider = { name: 'alpha', url: 'https://alpha.test/v1', key: '', useTransform: false };
    await context.updateProvider();
    assert.equal(payload.useTransform, false);
});

test('F12 concurrent pool toggles preserve every selection', async () => {
    const first = deferred();
    const writes = [];
    const context = providerContext(async (action, params) => {
        writes.push([...params.names]);
        if (writes.length === 1) await first.promise;
        return { success: true };
    });
    const alpha = context.toggleLocalBridgeExcluded('alpha');
    const beta = context.toggleLocalBridgeExcluded('beta');
    await new Promise(resolve => setImmediate(resolve));
    first.resolve();
    await Promise.all([alpha, beta]);
    assert.deepEqual(writes, [['alpha'], ['alpha', 'beta']]);
    assert.deepEqual(context.localBridgeExcluded, ['alpha', 'beta']);
});

for (const failure of ['error', 'throw', 'cancel']) {
    test(`F13 pool ${failure} preserves committed state and subsequent writes`, async () => {
        let calls = 0;
        const context = providerContext(async () => {
            if (++calls > 1) return { success: true };
            if (failure === 'throw') throw new Error('offline');
            return failure === 'cancel' ? { canceled: true } : { error: 'write failed' };
        });
        await context.toggleLocalBridgeExcluded('alpha');
        assert.deepEqual(context.localBridgeExcluded, []);
        if (failure !== 'cancel') assert.equal(context.messages[0].type, 'error');
        await context.toggleLocalBridgeExcluded('beta');
        assert.deepEqual(context.localBridgeExcluded, ['beta']);
    });
}

for (const input of ['-1', '1.5', '1e6', '0', '9007199254740992']) {
    test(`F14 budget rejects ${input} without changing its meaning`, async () => {
        let requests = 0;
        const context = codexContext(async () => { requests++; return { success: true }; });
        context.modelContextWindowInput = input;
        context.sanitizePositiveIntegerDraft('modelContextWindowInput');
        assert.equal(context.modelContextWindowInput, input);
        await context.onModelContextWindowBlur();
        assert.equal(requests, 0);
        assert.equal(context.messages[0].type, 'error');
    });
}

test('F15 selected model quotes and backslashes survive TOML round trip', () => {
    const { normalizeTopLevelConfigWithTemplate } = cliFunctions(['normalizeTopLevelConfigWithTemplate'], cliUtils);
    const selected = 'model"with\\slashes';
    const output = normalizeTopLevelConfigWithTemplate(template, 'alpha', selected);
    assert.equal(toml.parse(output).model, selected);
});

test('F16 top level replacements preserve nested fields and multiline strings', () => {
    const names = ['normalizeTopLevelConfigWithTemplate', 'applyServiceTierToTemplate', 'applyReasoningEffortToTemplate', 'applyPositiveIntegerConfigToTemplate', 'normalizePositiveIntegerParam'];
    const functions = cliFunctions(names, cliUtils);
    const input = '# keep comment\nnote="""\nmodel="string-content"\n[not_a_table]\n"""\n[model_providers.alpha]\nmodel="nested"\nservice_tier="fast"\nmodel_reasoning_effort="high"\nmodel_context_window=123\n';
    let output = functions.normalizeTopLevelConfigWithTemplate(input, 'alpha', 'top-model');
    output = functions.applyServiceTierToTemplate(output, 'standard');
    output = functions.applyReasoningEffortToTemplate(output, 'low');
    output = functions.applyPositiveIntegerConfigToTemplate(output, 'model_context_window', 456);
    const parsed = toml.parse(output);
    assert.equal(parsed.model, 'top-model');
    assert.equal(parsed.model_reasoning_effort, 'low');
    assert.equal(parsed.model_context_window, 456);
    assert.equal(parsed.service_tier, undefined);
    assert.deepEqual(parsed.model_providers.alpha, toml.parse(input).model_providers.alpha);
    assert.equal(parsed.note, toml.parse(input).note);
    assert.ok(output.includes('# keep comment'));
});

test('F17 catalog fallback preserves the remote failure and catalog origin', async () => {
    const { fetchModelsFromBaseUrl } = cliFunctions(['fetchModelsFromBaseUrl'], {
        buildModelsCacheKey: () => 'synthetic', readModelsCacheEntry: () => null, g_modelsInFlight: new Map(),
        fetchModelsFromBaseUrlCore: async () => ({ error: 'Request failed: 401' }),
        getSupplementalModelsForBaseUrl: () => ['catalog-model'],
        mergeModelCatalog: (remote, supplemental) => [...remote, ...supplemental], writeModelsCacheEntry() {}
    });
    const result = await fetchModelsFromBaseUrl('https://fake.test', 'SYNTHETIC_KEY');
    assert.equal(result.source, 'catalog');
    assert.equal(result.remoteError, 'Request failed: 401');
    assert.deepEqual(result.models, ['catalog-model']);
});

test('F17 catalog warning reaches the model UI and clears on the next success', async () => {
    let result = { models: ['catalog-model'], source: 'catalog', remoteError: 'Request failed: 401' };
    const { createStartupClaudeMethods } = await import('../../web-ui/modules/app.methods.startup-claude.mjs');
    const context = { currentProvider: 'alpha', currentModel: 'catalog-model', ...createStartupClaudeMethods({ api: async () => result }) };
    await context.loadModelsForProvider('alpha');
    assert.equal(context.modelsSource, 'catalog');
    assert.equal(context.codexModelsWarning, 'Request failed: 401');
    assert.deepEqual(context.models, ['catalog-model']);
    result = { models: ['catalog-model'], source: 'remote' };
    await context.loadModelsForProvider('alpha');
    assert.equal(context.codexModelsWarning, '');
});

test('F18 health rejects HTML, invalid JSON and model catalogs despite HTTP 200', async () => {
    const { runRemoteHealthCheck } = await import('../../cli/config-health.js');
    for (const body of ['<html>login</html>', '{}', '{bad json', '{"data":[{"id":"model"}]}']) {
        const result = await runRemoteHealthCheck('alpha', { base_url: 'https://fake.test/v1' }, 'model', {
            probeJsonPost: async () => ({ ok: true, status: 200, body })
        });
        assert.equal(result.remote.ok, false, body);
        assert.equal(result.issues[0].code, 'remote-model-probe-invalid-response');
    }
});

test('F18 valid model output is healthy', async () => {
    const { runRemoteHealthCheck } = await import('../../cli/config-health.js');
    const result = await runRemoteHealthCheck('alpha', { base_url: 'https://fake.test/v1', wire_api: 'responses' }, 'model', {
        probeJsonPost: async () => ({ ok: true, status: 200, body: JSON.stringify({ id: 'resp_synthetic', object: 'response', status: 'completed', output: [] }) })
    });
    assert.equal(result.remote.ok, true);
});

test('F19 a named provider speed test never substitutes GET models for generation', () => {
    const { resolveSpeedTestTarget } = cliFunctions(['resolveSpeedTestTarget'], {
        readConfigOrVirtualDefault: () => ({ config: { model: 'model', model_providers: { alpha: { base_url: 'https://fake.test/v1' } } } }),
        hasConfigLoadError: () => false, readCurrentModels: () => ({}),
        buildModelProbeSpecs: () => [{ url: 'https://fake.test/v1/responses', body: { model: 'model' } }],
        buildApiProbeUrlCandidates: () => ['https://fake.test/v1/models']
    });
    const result = resolveSpeedTestTarget({ name: 'alpha' });
    assert.ok(result.candidates.length);
    assert.ok(result.candidates.every(candidate => candidate.method === 'POST'));
});

test('F19 speed tests require HTTP success and real model output', async () => {
    const { isModelProbePayload } = await import('../../lib/cli-models-utils.js');
    for (const result of [{ ok: true, status: 404, body: '{}' }, { ok: true, status: 200, body: '<html>login</html>' }]) {
        const { runSpeedTest } = cliFunctions(['runSpeedTest'], {
            SPEED_TEST_TIMEOUT_MS: 1000, probeJsonPost: async () => result, isModelProbePayload
        });
        const measured = await runSpeedTest('https://fake.test/v1/responses', '', { method: 'POST' });
        assert.equal(measured.ok, false);
        assert.ok(measured.error);
    }
});

test('F20 committed configuration with a failed reload is not reported as fully refreshed', async () => {
    const context = codexContext(async action => action === 'get-config-template' ? { template: 'ok' } : { success: true });
    context.loadAll = async () => false;
    const result = await context.applyCodexConfigDirect();
    assert.equal(result.success, true);
    assert.equal(result.refreshFailed, true);
    assert.ok(context.messages.some(message => message.type === 'error'));
    assert.equal(context.messages.some(message => message.type === 'success'), false);
});

test('F20 template apply distinguishes committed from refreshed state', async () => {
    const context = codexContext();
    Object.assign(context, { configTemplateContent: 'ok', configTemplateContext: 'codex', _configChangeApiHandler: true, showConfigTemplateModal: true, loadAll: async () => false });
    const result = await context.applyConfigTemplate();
    assert.equal(result.success, true);
    assert.equal(result.refreshFailed, true);
    assert.equal(context.showConfigTemplateModal, false);
    assert.equal(context.messages[0].type, 'error');
});

test('F21 deleting the active provider loads the replacement model list', async () => {
    const context = providerContext(async () => ({ success: true, switched: true, provider: 'beta', model: 'beta-model' }));
    Object.assign(context, { currentProvider: 'alpha', currentModel: 'alpha-model', currentModels: { alpha: 'alpha-model' }, models: ['alpha-model'] });
    const loads = [];
    context.loadModelsForProvider = async name => { loads.push(name); context.models = ['beta-model']; };
    await context.deleteProvider('alpha');
    assert.equal(context.currentProvider, 'beta');
    assert.equal(context.currentModel, 'beta-model');
    assert.deepEqual(context.models, ['beta-model']);
    assert.deepEqual(loads, ['beta']);
    assert.equal(context.currentModels.beta, 'beta-model');
});

test('F22 beforeunload protects Codex drafts, previews and active writes', async () => {
    const { createAgentsMethods } = await import('../../web-ui/modules/app.methods.agents.mjs');
    for (const pending of [
        { codexApplying: true }, { configChangePreview: { target: 'codex' } }, { configChangeBusy: true },
        { showConfigTemplateModal: true, configTemplateContext: 'codex', configTemplateContent: 'edited', configTemplateOriginalContent: 'saved' },
        { currentModel: 'draft-model' }, { modelContextWindowInput: '-1' }
    ]) {
        const context = Object.assign(codexContext(), createAgentsMethods());
        context.codexCommittedSelection = Object.fromEntries(['currentProvider', 'currentModel', 'serviceTier', 'modelReasoningEffort', 'modelContextWindowInput', 'modelAutoCompactTokenLimitInput'].map(key => [key, context[key]]));
        Object.assign(context, pending);
        let prevented = false;
        context.handleBeforeUnload({ preventDefault() { prevented = true; } });
        assert.equal(prevented, true, JSON.stringify(pending));
    }
});

test('F22 an unchanged editor and clean selectors do not block leaving', async () => {
    const { createAgentsMethods } = await import('../../web-ui/modules/app.methods.agents.mjs');
    const context = Object.assign(codexContext(), createAgentsMethods());
    context.codexCommittedSelection = { currentModel: context.currentModel };
    Object.assign(context, { showConfigTemplateModal: true, configTemplateContext: 'codex', configTemplateContent: 'saved', configTemplateOriginalContent: 'saved' });
    let prevented = false;
    context.handleBeforeUnload({ preventDefault() { prevented = true; } });
    assert.equal(prevented, false);
});

test('F15 F16 control characters, multiline values, arrays, BOM and CRLF remain valid', () => {
    const { normalizeTopLevelConfigWithTemplate } = cliFunctions(['normalizeTopLevelConfigWithTemplate'], cliUtils);
    const selected = 'quotes"\\with\n\t\u0000control';
    for (const input of [
        'model="old"',
        '"model"="""old\nmultiline"""\n[model_providers.alpha]\nmodel="nested"',
        '\uFEFFnotes=[\r\n ["array"],\r\n]\r\nmodel="old"\r\n[model_providers.alpha]\r\nmodel="nested"\r\n',
        'notes=\'\'\'literal\nmodel="inside"\n\'\'\'\nmodel="old"\n[model_providers.alpha]\nmodel="nested"\n'
    ]) {
        const output = normalizeTopLevelConfigWithTemplate(input, 'alpha', selected);
        const parsed = toml.parse(output.replace(/^\uFEFF/, ''));
        assert.equal(parsed.model, selected);
        if (parsed.model_providers) assert.equal(parsed.model_providers.alpha.model, 'nested');
        if (input.startsWith('\uFEFF')) {
            assert.ok(output.startsWith('\uFEFF'));
            assert.equal(output.replace(/\r\n/g, '').includes('\n'), false);
        }
    }
});

test('F12 pool toggles can reverse without losing other committed members', async () => {
    const context = providerContext(async () => ({ success: true }));
    await Promise.all([context.toggleLocalBridgeExcluded('alpha'), context.toggleLocalBridgeExcluded('beta'), context.toggleLocalBridgeExcluded('alpha')]);
    assert.deepEqual(context.localBridgeExcluded, ['beta']);
});

test('F09 a deliberately cleared key is sent after original-key load failure', async () => {
    let payload;
    const context = providerContext(async (action, params) => {
        if (action === 'get-provider-key') return { error: 'read failed' };
        payload = params; return { success: true };
    });
    await context.openEditModal(context.providersList[0]);
    context.editingProvider.key = '';
    await context.updateProvider();
    assert.equal(payload.key, '');
});

test('F11 conversion preserves current direct credentials and restores upstream without form values', () => {
    let content = 'model_provider="alpha"\nmodel="model"\n[model_providers.alpha]\nbase_url="https://current.test/v1"\npreferred_auth_method="SYNTHETIC_CURRENT_KEY"\n';
    let saved = { baseUrl: 'https://older.test/v1', apiKey: 'SYNTHETIC_OLDER_KEY' };
    const { cmdUpdate } = cliFunctions(['cmdUpdate', 'collectTomlMultilineStringRanges', 'isIndexInRanges'], {
        ...cliUtils, toml, CONFIG_FILE: 'memory.toml', OPENAI_BRIDGE_SETTINGS_FILE: 'memory-bridge.json', DEFAULT_WEB_OPEN_HOST: '127.0.0.1',
        fs: { readFileSync: () => content }, readConfig: () => toml.parse(content), writeConfig: value => { content = value; },
        isNonEditableProvider: () => false, normalizeOpenaiBridgeMaxRetries: () => 0, resolveProviderOpenaiBridgeMaxRetries: () => 0, resolveWebPort: () => 12345,
        escapeRegex: value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        findProviderSectionRanges: source => [{ start: source.indexOf('[model_providers.alpha]'), end: source.length }],
        readOpenaiBridgeSettings: () => ({ providers: { alpha: saved } }),
        upsertOpenaiBridgeProvider(_file, _name, baseUrl, apiKey) { saved = { baseUrl, apiKey }; return { success: true }; }
    });
    cmdUpdate('alpha', undefined, undefined, true, { useTransform: true });
    assert.equal(saved.baseUrl, 'https://current.test/v1');
    assert.equal(saved.apiKey, 'SYNTHETIC_CURRENT_KEY');
    cmdUpdate('alpha', undefined, undefined, true, { useTransform: false });
    const provider = toml.parse(content).model_providers.alpha;
    assert.equal(provider.base_url, 'https://current.test/v1');
    assert.equal(provider.preferred_auth_method, 'SYNTHETIC_CURRENT_KEY');
    assert.equal(provider.codexmate_bridge, undefined);
});

test('F12 initial pool loading finishes before toggles derive their replacement list', async () => {
    const read = deferred();
    const writes = [];
    const context = providerContext(async (action, params) => {
        if (action === 'local-bridge-get-excluded') return read.promise;
        writes.push(params.names); return { success: true };
    });
    const loading = context.loadLocalBridgeExcluded();
    const toggling = context.toggleLocalBridgeExcluded('alpha');
    read.resolve({ excludedProviders: ['gamma'] });
    await Promise.all([loading, toggling]);
    assert.deepEqual(writes, [['gamma', 'alpha']]);
});

test('F12 a late pool read cannot replace a newer committed write', async () => {
    const read = deferred();
    const write = deferred();
    const context = providerContext(async action => action === 'local-bridge-get-excluded' ? read.promise : write.promise);
    const toggling = context.toggleLocalBridgeExcluded('alpha');
    await new Promise(resolve => setImmediate(resolve));
    const loading = context.loadLocalBridgeExcluded();
    write.resolve({ success: true });
    await toggling;
    read.resolve({ excludedProviders: [] });
    await loading;
    assert.deepEqual(context.localBridgeExcluded, ['alpha']);
});

test('F04 an Enter followed by blur does not queue the same save twice', async () => {
    const gate = deferred();
    let writes = 0;
    const context = codexContext(async action => {
        if (action === 'get-config-template') return { template: 'ok' };
        writes++; await gate.promise; return { success: true };
    });
    const first = context.applyCodexConfigDirect({ modelContextWindow: 123456 });
    await new Promise(resolve => setImmediate(resolve));
    await context.applyCodexConfigDirect({ modelContextWindow: 123456 });
    gate.resolve();
    await first;
    assert.equal(writes, 1);
});

test('F04 blur after a committed selection does not open another write preview', async () => {
    let writes = 0;
    const context = codexContext(async () => { writes++; return { success: true }; });
    context.codexCommittedSelection = Object.fromEntries(['currentProvider', 'currentModel', 'serviceTier', 'modelReasoningEffort', 'modelContextWindowInput', 'modelAutoCompactTokenLimitInput'].map(key => [key, context[key]]));
    const result = await context.applyCodexConfigDirect();
    assert.equal(result.unchanged, true);
    assert.equal(writes, 0);
});

test('F10 untouched URLs load correctly and closing the editor rejects late fill', async () => {
    for (const close of [false, true]) {
        const upstream = deferred();
        const context = providerContext(async action => action === 'get-provider-key' ? { key: '' } : upstream.promise);
        const opening = context.openEditModal({ name: 'alpha', url: 'http://127.0.0.1/bridge/openai/alpha/v1', codexmate_bridge: 'openai' });
        await new Promise(resolve => setImmediate(resolve));
        if (close) context.closeEditModal();
        upstream.resolve({ baseUrl: 'https://saved.test/v1' });
        await opening;
        assert.equal(context.editingProvider.url, close ? '' : 'https://saved.test/v1');
    }
});

test('F20 a thrown reload keeps the committed result and reports refresh failure once', async () => {
    const context = codexContext(async action => action === 'get-config-template' ? { template: 'ok' } : { success: true });
    context.loadAll = async () => { throw new Error('offline'); };
    const result = await context.applyCodexConfigDirect();
    assert.equal(result.success, true);
    assert.equal(result.refreshFailed, true);
    assert.equal(context.messages.length, 1);
    assert.equal(context.messages[0].type, 'error');
});

test('F21 deleting the current provider invalidates its delayed model response', async () => {
    const alpha = deferred();
    const api = async (action, params) => action === 'delete-provider'
        ? { success: true, switched: true, provider: 'beta', model: 'beta-model' }
        : params.provider === 'alpha' ? alpha.promise : { models: ['beta-model'], source: 'remote' };
    const { createStartupClaudeMethods } = await import('../../web-ui/modules/app.methods.startup-claude.mjs');
    const context = Object.assign(providerContext(api), createStartupClaudeMethods({ api }), { currentProvider: 'alpha', currentModel: 'alpha-model', currentModels: { alpha: 'alpha-model' } });
    const loading = context.loadModelsForProvider('alpha');
    await context.deleteProvider('alpha');
    alpha.resolve({ models: ['stale-alpha'], source: 'remote' });
    await loading;
    assert.deepEqual(context.models, ['beta-model']);
    assert.equal(context.currentProvider, 'beta');
    assert.equal(context.modelsHasCurrent, true);
});
