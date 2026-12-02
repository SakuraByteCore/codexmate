import assert from 'assert';
import {
    readBundledWebUiCss,
    readBundledWebUiHtml
} from './helpers/web-ui-source.mjs';
import { captureCurrentBundledAppOptions } from './helpers/web-ui-app-options.mjs';
import { createI18nMethods } from '../../web-ui/modules/i18n.mjs';

test('sidebar language menu toggles and applies selected language', () => {
    const methods = createI18nMethods();
    const calls = [];
    const context = {
        languageMenuOpen: false,
        lang: 'zh',
        closeLanguageMenu: methods.closeLanguageMenu,
        $refs: { sideLanguageTrigger: { focus() { calls.push('focus'); } } },
        setLang(next) {
            calls.push(next);
            this.lang = next;
        }
    };

    methods.toggleLanguageMenu.call(context);
    assert.strictEqual(context.languageMenuOpen, true);
    methods.selectLanguage.call(context, 'en');
    assert.deepStrictEqual(calls, ['en', 'focus']);
    assert.strictEqual(context.languageMenuOpen, false);
});

test('sidebar language menu closes when focus leaves the dropdown', () => {
    const methods = createI18nMethods();
    const context = { languageMenuOpen: true };
    const parent = { contains: () => false };

    methods.handleLanguageMenuFocusOut.call(context, { currentTarget: parent, relatedTarget: {} });
    assert.strictEqual(context.languageMenuOpen, false);
});

test('sidebar exposes an accessible language dropdown menu', () => {
    const html = readBundledWebUiHtml();
    const styles = readBundledWebUiCss();

    assert.match(html, /class="side-language-menu"/);
    const trigger = html.match(/<div class="side-language-menu"[^>]*>[\s\S]*?<\/button>/);
    assert.ok(trigger, 'sidebar language trigger must exist');
    assert.match(trigger[0], /@keydown\.esc\.stop\.prevent="closeLanguageMenu\(true\)">/);
    assert.match(trigger[0], /<span>\{\{ lang === 'ja' \|\| lang === 'zh' \? currentLanguageLabel\(\) : lang\.toUpperCase\(\) \}\}<\/span>/);
    assert.doesNotMatch(trigger[0], /\{\{ t\('settings\.language\.sideLabel'/);
    assert.match(trigger[0], /:aria-label="t\('settings\.language\.sideLabel', \{ language: currentLanguageLabel\(\) \}\)"/);
    assert.match(html, /:aria-expanded="languageMenuOpen \? 'true' : 'false'"/);
    assert.match(html, /aria-haspopup="menu"/);
    assert.match(html, /class="side-language-dropdown" role="menu"/);
    assert.match(html, /role="menuitemradio"/);
    assert.match(styles, /\.side-language-dropdown\s*\{[^}]*position:\s*absolute;[^}]*bottom:\s*calc\(100% \+ var\(--side-popup-gap\)\);/);
    assert.match(styles, /\.side-language-menu\s*\{[^}]*position:\s*relative;/);
    assert.match(html, /class="side-rail-footer">\s*<div class="side-language-menu"[\s\S]*?class="side-rail-action side-announcement-button"/);
    assert.match(styles, /--side-toolbar-height:\s*52px;/);
    assert.match(styles, /\.side-rail-footer\s*\{[^}]*position:\s*relative;[^}]*flex-direction:\s*row;[^}]*min-height:\s*var\(--side-toolbar-height\);[^}]*align-items:\s*center;/);
    assert.match(styles, /\.sidebar-collapsed \.side-rail\s*\{[^}]*padding:\s*14px 8px 0;/);
    assert.match(styles, /\.side-language-menu \.side-rail-action\s*\{[^}]*width:\s*100%;[^}]*height:\s*auto;[^}]*min-height:\s*34px;/);
    assert.match(styles, /\.side-rail-action\s*\{[^}]*display:\s*flex;[^}]*height:\s*34px;[^}]*border-radius:\s*999px;/);
    assert.match(styles, /\.side-language-option\s*\{[^}]*min-height:\s*36px;/);
});

test('session source pills use the shared top spacing rhythm', () => {
    const styles = readBundledWebUiCss();

    assert.match(styles, /\.session-selector-section\s*\{[^}]*padding:\s*0 10px 8px;[^}]*gap:\s*0;/);
});

test('sidebar stays collapsed without a collapse or expand control', async () => {
    const options = await captureCurrentBundledAppOptions();
    const html = readBundledWebUiHtml();
    assert.strictEqual(options.data().sidebarCollapsed, true);
    assert.match(html, /:class="\['app-shell', 'sidebar-collapsed', \{ standalone: sessionStandalone \}\]"/);
    assert.doesNotMatch(html, /side-rail-collapse-toggle|@click="toggleSidebarCollapsed"/);
    assert.doesNotMatch(html, /'sidebar-collapsed': sidebarCollapsed/);
    assert.match(html, /class="side-rail" v-if="!sessionStandalone"/);
    assert.match(html, /@click="onMainTabClick\('dashboard', \$event\)"/);
});
