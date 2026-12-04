import assert from 'node:assert/strict';
import { test, type Browser } from '@e2e-dev/web';
import { expect } from 'e2e';
import accessToken from './access-token.cjs';

const LANGUAGES = [
    { htmlLang: 'en', name: 'English', session: 'Session Browser', knowledge: 'Shared Knowledge' },
    { htmlLang: 'vi', name: 'Tiếng Việt', session: 'Trình duyệt phiên', knowledge: 'Kho tri thức' },
    { htmlLang: 'ja', name: '日本語', session: 'セッション閲覧', knowledge: '共有ナレッジ' },
    { htmlLang: 'zh-TW', name: '繁體中文', session: '會話瀏覽', knowledge: '共享知識庫' },
    { htmlLang: 'zh-CN', name: '中文', session: '会话浏览', knowledge: '共享知识库' }
];

async function clippedSidebarText(browser: Browser) {
    return browser.evaluate(() => {
        const selectors = ['.brand-kicker', '.side-section-title', 'button .side-item-title',
            '.side-update-title', '.side-language-menu .side-rail-action span',
            '.side-language-option span', '.side-language-option small'];
        const failures: string[] = [];
        const rail = document.querySelector('.side-rail')!;
        const railBox = rail.getBoundingClientRect();
        const nav = rail.querySelector('.side-rail-nav')!;
        const navBox = nav.getBoundingClientRect();
        const footer = rail.querySelector('.side-rail-footer')!.getBoundingClientRect();
        const popup = rail.querySelector('.side-language-dropdown')!.getBoundingClientRect();
        if (nav.scrollWidth > nav.clientWidth || navBox.bottom > footer.top + 1) failures.push('nav overflows its column');
        const trigger = rail.querySelector('.side-language-menu .side-rail-action')!.getBoundingClientRect();
        if (popup.top < 0 || popup.left < 0 || popup.right > window.innerWidth || popup.bottom >= trigger.top) {
            failures.push(`language menu exceeds available space: ${JSON.stringify(popup)}`);
        }
        for (const label of rail.querySelectorAll(`:is(${selectors.join(',')})`)) {
            const parent = label.closest('button, .brand-head, .side-section')!;
            const box = label.getBoundingClientRect();
            const row = parent.getBoundingClientRect();
            const bounds = label.closest('.side-language-dropdown') ? popup : railBox;
            const icons = [...parent.querySelectorAll(':scope > svg, :scope > .side-update-dot, :scope > .brand-logo')]
                .map(icon => icon.getBoundingClientRect());
            const range = document.createRange();
            range.selectNodeContents(label);
            // Measure the entire string, not just the label's potentially clipped box.
            const fragments = [...range.getClientRects()];
            const outside = fragments.some(rect => (
                rect.left < Math.max(box.left, row.left, bounds.left) - 1 ||
                rect.right > Math.min(box.right, row.right, bounds.right) + 1 ||
                (rect.top + rect.bottom) / 2 < Math.max(box.top, row.top) ||
                (rect.top + rect.bottom) / 2 > Math.min(box.bottom, row.bottom) ||
                icons.some(icon => rect.left < icon.right - 1 && rect.right > icon.left + 1 &&
                    rect.top < icon.bottom - 1 && rect.bottom > icon.top + 1)
            ));
            if (!label.textContent?.trim() || !fragments.length || outside) {
                failures.push(`${label.className || label.tagName}: ${label.textContent}`);
            }
        }
        return failures;
    });
}

test('侧栏完整显示五种语言的导航、更新提示和语言菜单', async ({ app, browser }) => {
    const update = browser.locator('.side-update-notice');
    const trigger = browser.locator('.side-language-menu .side-rail-action');
    const menu = browser.locator('.side-language-dropdown');
    const announcement = browser.locator('.side-announcement-button');
    const sessions = browser.locator('#side-tab-sessions');
    await browser.route(/\/api$/, async route => {
        const { action } = JSON.parse(route.request.postData || '{}');
        if (action !== 'version-status') return route.continue();
        await route.fulfill({ json: { currentVersion: '0.0.1', latestVersion: '999.123456789012345.0' } });
    });
    await browser.setViewport({ width: 1440, height: 900 });
    await app.open(accessToken.entryPath);
    await expect(update).toHaveAttribute('class', /side-update-notice--available/);
    for (const viewport of [{ width: 1440, height: 900 }, { width: 821, height: 450 }]) {
        await browser.setViewport(viewport);
        for (const { htmlLang, name, session, knowledge } of LANGUAGES) {
            await trigger.tap();
            await expect(menu).toBeVisible();
            await expect(browser.locator('.side-language-option')).toHaveCount(LANGUAGES.length);
            const option = browser.locator(`.side-language-option:has(span:text-is('${name}'))`);
            await option.tap();
            await expect(browser.locator('html')).toHaveAttribute('lang', htmlLang);
            await expect(menu).toBeHidden();
            await expect(browser.locator('#side-tab-sessions .side-item-title')).toHaveText(session);
            await expect(browser.locator('#side-tab-knowledge .side-item-title')).toHaveText(knowledge);
            await trigger.tap();
            await expect(option).toHaveAttribute('aria-checked', 'true');
            assert.deepEqual(await clippedSidebarText(browser), [], `${htmlLang} at ${viewport.width}×${viewport.height}`);
            await browser.keyboard.press('Escape');
            await expect(menu).toBeHidden();
        }
    }
    // Confirm taller rows remain reachable and fixed footer controls do not overlap the nav.
    const trash = browser.locator('#side-tab-trash');
    await trash.tap();
    await expect(trash).toHaveAttribute('aria-current', 'page');
    await expect(browser.locator('#panel-trash')).toBeVisible();
    assert.ok(await browser.evaluate(() => {
        const nav = document.querySelector('.side-rail-nav')!;
        const trashRow = document.querySelector('#side-tab-trash')!.getBoundingClientRect();
        const navBox = nav.getBoundingClientRect();
        return nav.scrollTop > 0 && trashRow.top >= navBox.top - 1 && trashRow.bottom <= navBox.bottom + 1;
    }), 'the last navigation row is fully reachable by scrolling');
    await sessions.tap();
    await expect(sessions).toHaveAttribute('aria-current', 'page');
    await update.tap();
    await expect(browser.locator('.app-update-modal')).toBeVisible();
    await browser.locator('#app-update-close').tap();
    await announcement.tap();
    await expect(browser.locator('.project-announcement-modal')).toBeVisible();
    await browser.locator('.project-announcement-close').tap();
    await expect(browser.locator('.project-announcement-modal')).toBeHidden();

    await browser.setViewport({ width: 820, height: 450 });
    await expect(browser.locator('.side-rail')).toBeHidden();
    const topSessions = browser.locator('#tab-sessions');
    await expect(topSessions).toHaveAttribute('aria-selected', 'true');
    await browser.locator('#tab-dashboard').tap();
    await expect(browser.locator('#panel-dashboard')).toBeVisible();
    await topSessions.tap();
    await expect(browser.locator('#panel-sessions')).toBeVisible();
});


test('共享知识库支持侧栏、紧凑导航、刷新恢复与显式直达', async ({ app, browser }) => {
    async function waitForSavedTab(tab: string) {
        const savedTab = await browser.evaluate(async ({ tab, token }) => {
            let saved = '';
            for (let attempt = 0; attempt < 25; attempt++) {
                const response = await fetch('/api', {
                    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                    body: JSON.stringify({ action: 'get-web-ui-preferences' })
                });
                if (!response.ok) throw new Error(`get-web-ui-preferences: ${response.status}`);
                saved = (await response.json()).preferences.navigation.mainTab;
                if (saved === tab) return saved;
                await new Promise(resolve => setTimeout(resolve, 120));
            }
            return saved;
        }, { tab, token: accessToken.token });
        assert.equal(savedTab, tab);
    }
    const panel = browser.locator('#panel-knowledge');
    const side = browser.locator('#side-tab-knowledge');
    const top = browser.locator('#tab-knowledge');
    await browser.setViewport({ width: 1440, height: 900 });
    await app.open(`${accessToken.entryPath}&tab=dashboard`);
    await expect(browser.locator('#panel-dashboard')).toBeVisible();
    await side.tap();
    await expect(side).toHaveAttribute('aria-current', 'page');
    await expect(panel).toBeVisible();
    await waitForSavedTab('knowledge');
    await browser.reload();
    await expect(side).toHaveAttribute('aria-current', 'page');
    await expect(panel).toBeVisible();
    await browser.setViewport({ width: 390, height: 844 });
    await expect(side).toBeHidden();
    await expect(top).toHaveAttribute('aria-selected', 'true');
    await browser.locator('#tab-dashboard').tap();
    await expect(browser.locator('#panel-dashboard')).toBeVisible();
    await top.tap();
    await expect(top).toHaveAttribute('aria-selected', 'true');
    await expect(panel).toBeVisible();
    await browser.locator('#tab-dashboard').tap();
    await expect(browser.locator('#panel-dashboard')).toBeVisible();
    await waitForSavedTab('dashboard');
    await app.open(`${accessToken.entryPath}&tab=knowledge`);
    await expect(top).toHaveAttribute('aria-selected', 'true');
    await expect(panel).toBeVisible();
    await expect(browser.locator('#knowledge-file')).toBeVisible();
});
