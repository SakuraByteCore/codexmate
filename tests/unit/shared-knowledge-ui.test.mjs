import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sharedKnowledgeMixin } from '../../web-ui/modules/shared-knowledge.mjs';
import { DICT } from '../../web-ui/modules/i18n.dict.mjs';
import { createMainTabsComputed } from '../../web-ui/modules/app.computed.main-tabs.mjs';

const fixture = rel => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');

test('both navigation surfaces, the panel and all runtime knowledge keys are localized', () => {
    const header = fixture('web-ui/partials/index/layout-header.html');
    const panel = fixture('web-ui/partials/index/panel-knowledge.html');
    const state = fixture('web-ui/modules/shared-knowledge.mjs');
    const keys = new Set([...`${header}\n${panel}\n${state}`.matchAll(/'(tab\.knowledge|knowledge\.\w+)'/g)].map(match => match[1]));
    assert.match(header, /id="tab-knowledge"[\s\S]*?aria-controls="panel-knowledge"[\s\S]*?onMainTabClick\('knowledge'/);
    assert.match(header, /id="side-tab-knowledge"[\s\S]*?onMainTabClick\('knowledge'/);
    assert.match(panel, /v-if="mainTab === 'knowledge'" id="panel-knowledge"/);
    assert.match(panel, /textarea id="knowledge-content"/);
    assert.doesNotMatch(panel, /v-html/);
    const names = { zh: '共享知识库', 'zh-tw': '共享知識庫', en: 'Shared Knowledge', ja: '共有ナレッジ', vi: 'Kho tri thức' };
    for (const [locale, label] of Object.entries(names)) {
        for (const key of keys) assert.ok(DICT[locale][key]?.trim(), `${locale}: ${key}`);
        assert.equal(createMainTabsComputed().mainTabTitle.call({ mainTab: 'knowledge', t: key => DICT[locale][key] }), label);
    }
});

const response = (payload, status = 200) => new Response(JSON.stringify(payload), { status, headers: { 'Content-Type': 'application/json' } });
const viewModel = () => ({ ...sharedKnowledgeMixin.data(), ...sharedKnowledgeMixin.methods });

function interceptFetch(t, handler) {
    const original = globalThis.fetch;
    globalThis.fetch = (url, request) => handler(JSON.parse(request.body), url);
    t.after(() => { globalThis.fetch = original; });
}

test('rapid detail and search changes ignore older responses', async t => {
    const resolveRequest = new Map();
    interceptFetch(t, ({ action, params }, url) => {
        assert.match(url, /\/api$/);
        return new Promise(resolve => resolveRequest.set(`${action}:${params.id ?? params.query}`, resolve));
    });
    const vm = viewModel();
    const detailA = vm.openKnowledgeEntry('a');
    const detailB = vm.openKnowledgeEntry('b');
    resolveRequest.get('knowledge-get:b')(response({ entry: { id: 'b', content: 'newest' } }));
    await detailB;
    resolveRequest.get('knowledge-get:a')(response({ entry: { id: 'a', content: 'old' } }));
    await detailA;
    assert.equal(vm.knowledgeDraft.content, 'newest');
    vm.knowledgeQuery = 'old';
    const oldList = vm.loadKnowledgeEntries();
    vm.knowledgeQuery = 'next';
    const list = vm.loadKnowledgeEntries();
    resolveRequest.get('knowledge-list:next')(response({ entries: [{ id: 'b' }] }));
    await list;
    resolveRequest.get('knowledge-list:old')(response({}, 401));
    await oldList;
    assert.deepEqual(vm.knowledgeEntries, [{ id: 'b' }]);
    assert.equal(vm.knowledgeListError, '');
});

test('valid text uploads preserve content and failed updates retain the draft until an explicit merge', async t => {
    const vm = viewModel();
    const uploaded = '\uFEFF一行\r\n<script>literal text</script>';
    const entry = { id: 'b', title: 'notes', filename: 'notes.md', content: uploaded, revision: 'r1' };
    const next = { ...entry, content: 'Agent changes', revision: 'r2' };
    interceptFetch(t, ({ action, params }) => {
        if (action === 'knowledge-create') {
            assert.deepEqual(params, { content: uploaded, filename: 'notes.md', title: 'notes' });
            return response({ entry }, 201);
        }
        if (action === 'knowledge-list') return response({ entries: [] });
        if (action === 'knowledge-get') return response({ entry: next });
        assert.equal(action, 'knowledge-update');
        if (params.revision === 'r1') return response({ errorCode: 'knowledge-conflict' }, 409);
        assert.equal(params.revision, 'r2');
        assert.equal(params.content, 'my draft');
        return response({ entry: { ...next, content: params.content, revision: 'r3' } });
    });
    const file = new Blob([uploaded]);
    file.name = 'notes.md';
    await vm.chooseKnowledgeFile({ target: { files: [file], value: 'chosen' } });
    await vm.saveKnowledgeEntry();
    assert.equal(vm.knowledgeNotice, 'knowledge.saved');
    vm.knowledgeDraft.content = 'my draft';
    await vm.saveKnowledgeEntry();
    assert.equal(vm.knowledgeDraft.content, 'my draft');
    assert.equal(vm.knowledgeWriteError, 'knowledge.conflict');
    await vm.openKnowledgeEntry(entry.id, true);
    assert.equal(vm.knowledgeLatest.content, 'Agent changes');
    assert.equal(vm.knowledgeDraft.revision, 'r1');
    vm.useLatestKnowledgeRevision();
    assert.equal(vm.knowledgeDraft.content, 'my draft');
    await vm.saveKnowledgeEntry();
    assert.equal(vm.knowledgeDraft.revision, 'r3');
    assert.equal(vm.knowledgeNotice, 'knowledge.saved');
    await vm.chooseKnowledgeFile({ target: { files: [{ name: 'large.txt', size: 256 * 1024 + 1 }] } });
    assert.equal(vm.knowledgeWriteError, 'knowledge.tooLarge');
    assert.equal(vm.knowledgeDraft.content, 'my draft');
});
