import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createNavigationMethods } from '../../web-ui/modules/app.methods.navigation.mjs';
import { createSessionTrashMethods } from '../../web-ui/modules/app.methods.session-trash.mjs';
import { DICT } from '../../web-ui/modules/i18n.dict.mjs';
import { readBundledWebUiHtml, readProjectFile } from './helpers/web-ui-source.mjs';

function navigationContext() {
    const snapshots = [];
    const vm = {
        mainTab: 'dashboard', settingsTab: 'general', configMode: 'codex',
        ...createNavigationMethods({ configModeSet: new Set(['codex']), switchMainTabHelper(tab) { this.mainTab = tab; } }),
        ...createSessionTrashMethods(),
        persistWebUiPreferences(snapshot) { snapshots.push(snapshot); },
        scheduleAfterFrame(callback) { callback(); }
    };
    return { vm, snapshots };
}

test('Docs aliases select and persist maintenance even when Settings is already active', () => {
    const { vm, snapshots } = navigationContext();
    for (const startingTab of ['dashboard', 'settings']) {
        vm.mainTab = startingTab;
        vm.settingsTab = 'general';
        vm.switchMainTab(' DOCS ');
        assert.equal(vm.mainTab, 'settings');
        assert.equal(vm.settingsTab, 'data');
        assert.equal(snapshots.at(-1).navigation.mainTab, 'settings');
        assert.equal(snapshots.at(-1).navigation.settingsTab, 'data');
    }
});

test('About maps to maintenance while invalid tabs still fall back to general', () => {
    const { vm } = navigationContext();
    assert.equal(vm.normalizeSettingsTab('about'), 'data');
    assert.equal(vm.normalizeSettingsTab('data'), 'data');
    assert.equal(vm.normalizeSettingsTab('unknown'), 'general');
});

test('Settings keyboard navigation cycles only the two remaining panels', async () => {
    const { vm } = navigationContext();
    const selections = [
        ['ArrowRight', 'data'], ['ArrowRight', 'general'],
        ['ArrowLeft', 'data'], ['Home', 'general'], ['End', 'data']
    ];
    for (const [key, expected] of selections) {
        let prevented = false;
        await vm.onSettingsTabKeydown({ key, preventDefault() { prevented = true; } }, vm.settingsTab);
        assert.equal(vm.settingsTab, expected, key);
        assert.equal(prevented, true, key);
    }
});

test('Maintenance owns installation and update controls without duplicate navigation', () => {
    const html = readBundledWebUiHtml();
    const settings = readProjectFile('web-ui/partials/index/panel-settings.html');
    assert.equal((html.match(/id="panel-docs"/g) || []).length, 1);
    assert.doesNotMatch(html, /id="(?:side-)?tab-docs"|id="settings-tab-about"|id="settings-panel-about"/);
    assert.match(settings, /v-show="settingsTab === 'data'"[\s\S]*id="settings-about-check-update"[\s\S]*@include \.\/panel-docs\.html/);
    for (const action of ['downloadClaudeDirectory', 'downloadCodexDirectory', 'openProviderCacheModal', 'syncProviderCacheRecords', 'resetConfig']) {
        assert.ok(settings.includes(action), action);
    }
    const labels = { zh: '维护', 'zh-tw': '維護', en: 'Maintenance', ja: 'メンテナンス', vi: 'Bảo trì' };
    for (const [locale, label] of Object.entries(labels)) assert.equal(DICT[locale]['settings.tab.data'], label);
});
