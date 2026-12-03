import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { modelTestData, createModelTestMethods, modelTestMixin } from '../../web-ui/modules/model-test.mjs';
import { createI18nMethods } from '../../web-ui/modules/i18n.mjs';
import { zh } from '../../web-ui/modules/i18n/locales/zh.mjs';
import { en } from '../../web-ui/modules/i18n/locales/en.mjs';
import { ja } from '../../web-ui/modules/i18n/locales/ja.mjs';
import { vi } from '../../web-ui/modules/i18n/locales/vi.mjs';
import { zhTw as tw } from '../../web-ui/modules/i18n/locales/zh-tw.mjs';

function fixture(request) {
    return { ...modelTestData(), ...createModelTestMethods({ request }), t: (key, params) => params?.seconds || key,
        currentProvider: 'saved', currentModel: 'a', modelTestCatalogs: {
            codex: [{ name: 'saved', models: ['a', 'b'] }], pi: [{ name: 'pi-saved', models: ['pi-a'] }]
        } };
}

test('source selection uses saved models and preserves manual content without touching agent configuration', () => {
    const vm = fixture(() => assert.fail('selection must not send requests'));
    vm.selectModelTestProvider(); assert.equal(vm.modelTestProvider, 'saved'); assert.equal(vm.modelTestModel, 'a');
    vm.modelTestPrompt = '用户的问题'; vm.setModelTestTarget('pi');
    assert.equal(vm.modelTestProvider, 'pi-saved'); assert.equal(vm.modelTestModel, 'pi-a');
    assert.equal(vm.modelTestPrompt, '用户的问题'); assert.equal(vm.currentProvider, 'saved');
});

test('a pending real test rejects double clicks and source changes, then shows the actual reply and seconds', async () => {
    let complete; const calls = [];
    const vm = fixture((...args) => { calls.push(args); return new Promise(resolve => { complete = resolve; }); });
    vm.selectModelTestProvider(); vm.modelTestPrompt = '你好';
    const pending = vm.runModelTest(); await vm.runModelTest(); vm.setModelTestTarget('pi');
    assert.equal(calls.length, 1); assert.equal(vm.modelTestTarget, 'codex');
    assert.deepEqual(calls[0][1], { target: 'codex', provider: 'saved', model: 'a', prompt: '你好' });
    assert.equal(calls[0].length, 2, 'real tests must not pass a response deadline');
    complete({ ok: true, text: '真实回答', durationMs: 1250, responseModel: 'actual-a' }); await pending;
    assert.equal(vm.modelTestResult.text, '真实回答'); assert.equal(vm.modelTestDuration(), '1.25');
    vm.setModelTestTarget('pi'); assert.equal(vm.modelTestResult.provider, 'saved', 'result identity must not follow new selection');
    assert.equal(vm.modelTestRunning, false);
});

test('empty messages never call the API and failures retain entered content', async () => {
    const vm = fixture(async () => { throw new Error('timeout'); }); vm.selectModelTestProvider();
    await vm.runModelTest(); assert.equal(vm.modelTestError, 'modelTest.required');
    vm.modelTestPrompt = '保留问题'; await vm.runModelTest();
    assert.equal(vm.modelTestPrompt, '保留问题'); assert.equal(vm.modelTestResult.ok, false);
    assert.equal(vm.modelTestResult.error, 'timeout'); assert.equal(vm.modelTestRunning, false);
    vm.modelTestPrompt = 'x'.repeat(8001); await vm.runModelTest(); assert.equal(vm.modelTestError, 'modelTest.required');
});

test('Markdown response rendering requires sanitization and falls back to escaped plain text without libraries', () => {
    const vm = fixture(); vm.modelTestResult = { text: '**答案**<script>bad()</script>' };
    assert.equal(vm.modelTestPreview().unavailable, true);
    const previous = [globalThis.marked, globalThis.DOMPurify];
    try {
        globalThis.marked = { parse: () => '<p>答案</p><script>bad()</script>' };
        globalThis.DOMPurify = { sanitize: html => html.replace(/<script>.*?<\/script>/g, '') };
        assert.equal(vm.modelTestPreview().html, '<p>答案</p>');
    } finally { [globalThis.marked, globalThis.DOMPurify] = previous; }
});

test('testing is the only surface; group management is absent and localized test states remain available', () => {
    const html = fs.readFileSync(new URL('../../web-ui/partials/index/panel-routing.html', import.meta.url), 'utf8');
    assert.match(html, /routing-model-test\.html/);
    assert.doesNotMatch(html, /routing-management|routing-groups|routingDraft/);
    const panel = fs.readFileSync(new URL('../../web-ui/partials/index/routing-model-test.html', import.meta.url), 'utf8');
    assert.match(panel, /maxlength="8000"/); assert.match(panel, /aria-live="polite"/);
    assert.match(panel, /v-html="modelTestRenderedResponse.html"/);
    for (const key of Object.keys(zh).filter(key => key.startsWith('modelTest.'))) {
        for (const locale of [en, ja, vi, tw]) assert.equal(typeof locale[key], 'string', key);
    }
});

test('entering the tab reads only the test catalog without requesting or mounting group settings', () => {
    const calls = [];
    modelTestMixin.watch.mainTab.call({ loadModelTestCatalog: () => calls.push('catalog'), loadRouting: () => assert.fail('group state must not be read') }, 'routing');
    assert.deepEqual(calls, ['catalog']);
    assert.equal(Object.keys(modelTestMixin.data()).some(key => key.startsWith('routing')), false);
    assert.equal(Object.keys(modelTestMixin.methods).some(key => /Routing|routing/.test(key)), false);
    modelTestMixin.watch.mainTab.call({ loadModelTestCatalog: () => assert.fail('other tabs must not load models') }, 'config');
    const panel = fs.readFileSync(new URL('../../web-ui/partials/index/routing-model-test.html', import.meta.url), 'utf8');
    assert.doesNotMatch(panel, /modelTest\.(initial|waiting|management|placeholder)|<h2>/);
    assert.doesNotMatch(panel, /modelTest\.hint/);
    assert.match(panel, /modelTest\.incomplete/);
});

test('choosing the source persists only the subtab and restoration does not write preferences', () => {
    const writes = [];
    const vm = fixture(); vm.persistWebUiPreferences = snapshot => writes.push(snapshot);
    vm.setModelTestTarget('pi');
    assert.deepEqual(writes, [{ navigation: { modelTestTarget: 'pi' } }]);
    vm.__webUiPreferencesApplying = true; vm.setModelTestTarget('codex');
    assert.equal(writes.length, 1); assert.equal(vm.modelTestTarget, 'codex');
});

test('all supported locales name the page model testing without a response timeout description', () => {
    for (const [locale, name] of [[zh, '模型测试'], [tw, '模型測試'], [en, 'Model test'], [ja, 'モデルテスト'], [vi, 'Kiểm thử mô hình']]) {
        assert.equal(locale['tab.routing'], name);
        assert.equal(locale['title.routing'], name);
        assert.equal(locale['modelTest.hint'], undefined, 'the quota description must not remain in any locale');
    }
});

test('the refresh control shares the first source row instead of adding top whitespace', () => {
    const panel = fs.readFileSync(new URL('../../web-ui/partials/index/routing-model-test.html', import.meta.url), 'utf8');
    assert.match(panel, /^\s*<div class="routing-test">\s*<form/);
    assert.match(panel, /<div class="routing-test-heading">\s*<div class="segmented-control"[\s\S]*@click="setModelTestTarget\(target\)"[\s\S]*<\/div>\s*<button[^>]*@click="loadModelTestCatalog"/);
    assert.equal((panel.match(/class="routing-test-heading"/g) || []).length, 1);
    const css = fs.readFileSync(new URL('../../web-ui/styles/routing.css', import.meta.url), 'utf8');
    assert.match(css, /#panel-routing \.routing-test-heading \{ flex-wrap: nowrap; margin-bottom: 16px; \}/);
    assert.match(css, /#panel-routing \.routing-test-heading \.segmented-control \{[^}]*min-width: 0; margin-bottom: 0;/);
    assert.match(css, /#panel-routing \.routing-test-heading \.segmented-control \{ flex-direction: row;/);
    assert.match(css, /#panel-routing \.routing-icon-btn \{[^}]*min-width: 44px;/);
});

test('a confirmed batch locks one provider, sends each remote model once and continues after request and HTTP failures', async () => {
    const calls = [];
    let release;
    const vm = fixture(async (action, params) => {
        calls.push([action, params]);
        if (action === 'model-test-discover') return { models: ['one', 'two', 'two', 'three'], catalogId: 'catalog' };
        if (params.model === 'one') return await new Promise(resolve => { release = resolve; });
        if (params.model === 'two') throw new Error('network');
        return { ok: true, text: 'last reply', durationMs: 504, responseModel: 'alias' };
    });
    vm.selectModelTestProvider(); vm.modelTestPrompt = '  same question  ';
    vm.t = (key, params) => ({ key, params });
    vm.requestConfirmDialog = async ({ message }) => {
        assert.deepEqual(message, { key: 'modelTest.confirmAll', params: { provider: 'saved', count: 3 } });
        assert.equal(calls.length, 1, 'only directory reads before confirmation');
        return true;
    };
    vm.modelTestModel = null;
    const running = vm.runModelTest();
    await Promise.resolve(); await Promise.resolve();
    assert.equal(vm.modelTestRunning, true);
    assert.equal(vm.modelTestBatch.current, 'one');
    await vm.runAllModelTests(); await vm.runModelTest(); await vm.loadModelTestCatalog(); vm.setModelTestTarget('pi');
    assert.equal(vm.modelTestTarget, 'codex'); assert.equal(calls.length, 2);
    release({ ok: false, error: 'HTTP 429' }); await running;
    assert.deepEqual(calls, [
        ['model-test-discover', { target: 'codex', provider: 'saved' }],
        ...['one', 'two', 'three'].map(model => ['model-test-run', { target: 'codex', provider: 'saved', model, prompt: 'same question', catalogId: 'catalog' }])
    ]);
    assert.deepEqual(vm.modelTestBatch.results.map(result => result.error || result.text), ['HTTP 429', 'network', 'last reply']);
    assert.equal(vm.modelTestBatch.current, ''); assert.equal(vm.modelTestRunning, false);
    assert.equal(vm.modelTestPrompt, '  same question  ');
    vm.setModelTestTarget('pi'); assert.equal(vm.modelTestBatch.provider, 'saved');
});

test('cancelled, empty and failed discovery never send a model request or replace the previous result', async () => {
    for (const catalog of [{ models: ['one'], catalogId: 'catalog' }, { models: [] }, { error: 'HTTP 403' }]) {
        const vm = fixture(async action => { assert.equal(action, 'model-test-discover'); return catalog; });
        vm.selectModelTestProvider(); vm.modelTestPrompt = 'test';
        vm.modelTestResult = { text: 'earlier' };
        vm.requestConfirmDialog = async () => { assert.ok(catalog.models?.length); return false; };
        await vm.runAllModelTests();
        assert.equal(vm.modelTestError, catalog.error || (catalog.models.length ? '' : 'modelTest.batchEmpty'));
        assert.equal(vm.modelTestResult.text, 'earlier'); assert.equal(vm.modelTestBatch, null);
        assert.equal(vm.modelTestDiscovering, false); assert.equal(vm.modelTestRunning, false);
    }
});


test('the model list has a distinct All option and one submit button', () => {
    const panel = fs.readFileSync(new URL('../../web-ui/partials/index/routing-model-test.html', import.meta.url), 'utf8');
    assert.match(panel, /<select[^>]+v-model="modelTestModel" @change="saveModelTestSelection">[^]*?<option v-if="modelTestProvider" :value="null">\{\{ t\('modelTest.allModels'\) \}\}<\/option>[^]*?<option v-for="model in modelTestModels\(\)"/);
    assert.equal((panel.match(/type="submit"/g) || []).length, 1);
    assert.doesNotMatch(panel, /@click="runAllModelTests"/);
    assert.equal(ja['modelTest.allModels'], '全部');
});

test('the All option uses the active Web UI language without changing the selection', () => {
    const expected = { zh: '全部', 'zh-tw': '全部', en: 'All', ja: '全部', vi: 'Tất cả' };
    const vm = { ...fixture(() => assert.fail('changing language must not send a test')), ...createI18nMethods() };
    vm.selectModelTestProvider();
    vm.modelTestModel = null;
    assert.deepEqual(vm.languageOptions().map(({ code }) => code), Object.keys(expected));
    for (const [code, dictionary] of [['zh', zh], ['zh-tw', tw], ['en', en], ['ja', ja], ['vi', vi], ['zh', zh]]) {
        assert.equal(dictionary['modelTest.allModels'], expected[code], code);
        vm.setLang(code);
        assert.equal(vm.t('modelTest.allModels'), expected[code], code);
        assert.equal(vm.modelTestModel, null, code);
    }
});

test('All works without saved models, survives catalog refresh, and resets on provider change', async () => {
    const calls = [];
    const catalogs = { codex: [{ name: 'saved', models: [] }, { name: 'other', models: ['all'] }], pi: [] };
    const vm = fixture(async (action, params) => {
        calls.push([action, params]);
        if (action === 'model-test-catalog') return { catalogs };
        if (action === 'model-test-discover') return { models: ['remote'], catalogId: 'snapshot' };
        return { ok: true, text: 'reply' };
    });
    vm.requestConfirmDialog = async () => true;
    await vm.loadModelTestCatalog();
    assert.equal(vm.canRunModelTest(), false);
    vm.modelTestModel = null;
    vm.modelTestPrompt = 'test';
    assert.deepEqual(calls, [['model-test-catalog', undefined]], 'choosing All does not send a request');
    await vm.loadModelTestCatalog();
    assert.equal(vm.canRunModelTest(), true);
    await vm.runModelTest();
    assert.deepEqual(calls.slice(2), [
        ['model-test-discover', { target: 'codex', provider: 'saved' }],
        ['model-test-run', { target: 'codex', provider: 'saved', model: 'remote', prompt: 'test', catalogId: 'snapshot' }]
    ]);
    vm.modelTestProvider = 'other';
    vm.selectModelTestProvider({ type: 'change' });
    assert.equal(vm.modelTestModel, 'all', 'a real model ID named all stays distinct from the All option');
    await vm.runModelTest();
    assert.deepEqual(calls.at(-1), ['model-test-run', { target: 'codex', provider: 'other', model: 'all', prompt: 'test' }]);
    vm.modelTestModel = null;
    catalogs.codex = [catalogs.codex[0]];
    await vm.loadModelTestCatalog();
    assert.equal(vm.modelTestProvider, 'saved');
    assert.equal(vm.modelTestModel, '');
    assert.equal(vm.canRunModelTest(), false);
});


test('provider and model selections restore per source and provider without saving input or results', async () => {
    const storage = new Map();
    const getStorage = () => ({ getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) });
    const catalogs = { codex: [{ name: 'saved', models: ['a', 'b'] }, { name: 'alt', models: ['c'] }],
        pi: [{ name: 'pi-saved', models: ['pi-a'] }, { name: 'saved', models: ['pi-b'] }] };
    const request = async action => { assert.equal(action, 'model-test-catalog'); return { catalogs }; };
    const create = () => ({ ...fixture(request), ...createModelTestMethods({ request, getStorage }), modelTestCatalogs: { codex: [], pi: [] } });
    const vm = create();
    vm.setModelTestTarget('pi');
    assert.equal(storage.size, 0, 'no write before a user changes a dropdown');
    await vm.loadModelTestCatalog();
    vm.modelTestProvider = 'saved'; vm.selectModelTestProvider({ type: 'change' });
    vm.modelTestModel = null; vm.saveModelTestSelection();
    vm.setModelTestTarget('codex');
    vm.modelTestModel = 'b'; vm.saveModelTestSelection();
    vm.modelTestProvider = 'alt'; vm.selectModelTestProvider({ type: 'change' });
    assert.equal(vm.modelTestModel, 'c');
    vm.modelTestPrompt = 'unsaved text'; vm.modelTestResult = { text: 'reply not retained' };

    const reloaded = create();
    await reloaded.loadModelTestCatalog();
    assert.deepEqual([reloaded.modelTestProvider, reloaded.modelTestModel], ['alt', 'c']);
    reloaded.setModelTestTarget('pi');
    assert.deepEqual([reloaded.modelTestProvider, reloaded.modelTestModel], ['saved', null]);
    reloaded.setModelTestTarget('codex');
    reloaded.modelTestProvider = 'saved'; reloaded.selectModelTestProvider({ type: 'change' });
    assert.equal(reloaded.modelTestModel, 'b');
    assert.equal(reloaded.modelTestPrompt, ''); assert.equal(reloaded.modelTestResult, null);
    assert.equal(storage.size, 1);
    assert.deepEqual(JSON.parse([...storage.values()][0]), {
        codex: { provider: 'saved', models: { saved: 'b', alt: 'c' } },
        pi: { provider: 'saved', models: { saved: null } }
    });
    catalogs.codex[0].models = ['a'];
    await reloaded.loadModelTestCatalog();
    assert.deepEqual([reloaded.modelTestProvider, reloaded.modelTestModel], ['saved', 'a']);
    catalogs.codex = [catalogs.codex[1]];
    const afterRemoval = create(); await afterRemoval.loadModelTestCatalog();
    assert.deepEqual([afterRemoval.modelTestProvider, afterRemoval.modelTestModel], ['alt', 'c']);
});

test('unavailable or malformed selection storage does not prevent testing', async () => {
    const request = async (action, params) => { assert.equal(action, 'model-test-run'); return { ok: true, text: params.model }; };
    for (const getStorage of [() => { throw new Error('blocked'); }, () => ({ getItem: () => '{invalid', setItem: () => { throw new Error('quota'); } })]) {
        const vm = { ...fixture(request), ...createModelTestMethods({ request, getStorage }) };
        vm.selectModelTestProvider();
        assert.deepEqual([vm.modelTestProvider, vm.modelTestModel], ['saved', 'a']);
        vm.modelTestModel = 'b'; vm.saveModelTestSelection();
        vm.setModelTestTarget('pi'); vm.setModelTestTarget('codex');
        assert.equal(vm.modelTestModel, 'b');
        vm.modelTestPrompt = 'question'; await vm.runModelTest();
        assert.equal(vm.modelTestResult.text, 'b');
    }
});


test('closed batch results do not render Markdown, and opening a result renders it only once', async () => {
    const modelIds = Array.from({ length: 250 }, (_, index) => `batch-${index}`);
    const generated = [];
    const vm = fixture(async (action, params) => {
        if (action === 'model-test-discover') return { models: modelIds, catalogId: 'snapshot' };
        assert.equal(action, 'model-test-run');
        generated.push(params.model);
        return { ok: params.model !== modelIds[1], text: `**${params.model}**`, durationMs: 123 };
    });
    vm.selectModelTestProvider(); vm.modelTestPrompt = 'question'; vm.modelTestModel = null;
    vm.requestConfirmDialog = async () => true;
    const parsed = [];
    vm.modelTestPreview = result => { parsed.push(result.model); return { html: `<strong>${result.model}</strong>` }; };
    await vm.runModelTest();
    assert.deepEqual(generated, modelIds);
    assert.equal(vm.modelTestBatch.results.length, modelIds.length);
    assert.deepEqual(parsed, []);
    const [success, failure] = vm.modelTestBatch.results;
    for (const open of [true, false, true]) vm.toggleModelTestResult(success, { currentTarget: { open } });
    vm.toggleModelTestResult(failure, { currentTarget: { open: true } });
    assert.deepEqual(parsed, [modelIds[0]]);
    assert.equal(success.rendered.html, '<strong>batch-0</strong>');
    assert.equal(success.durationMs, 123);
    assert.equal(failure.open, true);
});
