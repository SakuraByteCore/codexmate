const assert = require('node:assert/strict');

async function commitPreview(page, cancel = false) {
    const modal = page.locator('.config-change-modal');
    await modal.waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => window.codexTestVm().hasPendingCodexDraft()), true);
    await modal.locator(cancel ? '.btn-cancel' : '.btn-confirm').click();
    await page.waitForFunction(() => {
        const vm = window.codexTestVm();
        return !vm.configChangeBusy && !vm.configChangeApplying && !vm.codexApplying && !vm.providerSwitchInProgress && !vm.loading;
    });
    // Preserve the same isolated installation precondition used by preparePage.
    // This does not start a real Codex process or validate its live configuration reload.
    await page.evaluate(() => { window.codexTestVm().installStatusTargets = [{ id: 'codex', installed: true }]; });
}

const card = (page, name) => page.locator('#panel-config-provider .card-list > .card').filter({ hasText: name }).first();

async function verifyBrowserActions(page, server) {
    await page.evaluate(() => { window.codexTestVm().configTemplateDiffConfirmEnabled = true; });
    const tier = page.locator('#panel-config-provider select:has(option[value="standard"])');
    for (const value of ['fast', 'standard', 'fast']) {
        await tier.selectOption(value);
        await commitPreview(page);
        const status = await server.api('status');
        assert.equal(status.serviceTier || 'standard', value);
        assert.equal(await tier.inputValue(), value);
    }
    const effort = page.locator('#panel-config-provider select:has(option[value="xhigh"])');
    for (const value of ['low', 'medium', 'xhigh', 'high']) {
        await effort.selectOption(value);
        await commitPreview(page);
        assert.equal((await server.api('status')).modelReasoningEffort || 'medium', value);
        assert.equal(await effort.inputValue(), value);
    }
    await card(page, 'beta').click();
    await commitPreview(page, true);
    assert.equal(await page.evaluate(() => window.codexTestVm().currentProvider), 'alpha');
    assert.equal((await server.api('status')).provider, 'alpha');
    for (const name of ['beta', 'alpha']) {
        await card(page, name).click();
        await commitPreview(page);
        assert.equal((await server.api('status')).provider, name);
        assert.equal(await page.evaluate(() => window.codexTestVm().currentModel), `${name}-model`);
    }
    const budget = page.locator('#codex-model-context-window');
    const originalBudget = await budget.inputValue();
    await budget.fill('-1');
    assert.equal(await budget.inputValue(), '-1');
    const beforeUnload = page.waitForEvent('dialog');
    const navigating = page.evaluate(() => { location.href = '/'; });
    const prompt = await beforeUnload;
    assert.equal(prompt.type(), 'beforeunload');
    await prompt.dismiss();
    await navigating.catch(() => {});
    assert.ok(page.url().startsWith(server.origin));
    await budget.fill('123456');
    await budget.press('Enter');
    await commitPreview(page);
    assert.equal((await server.api('status')).modelContextWindow, 123456);
    await budget.fill(originalBudget);
    await budget.press('Enter');
    await commitPreview(page);
    assert.equal(await page.evaluate(() => window.codexTestVm().hasPendingCodexDraft()), false);

    for (const enabled of [true, false]) {
        await card(page, 'alpha').locator('button[title="编辑"]').click();
        const edit = page.locator('.modal:has(#edit-provider-modal-title)');
        await edit.waitFor({ state: 'visible' });
        await edit.locator('input[type="checkbox"]').setChecked(enabled);
        await edit.locator('.btn-confirm').click();
        await commitPreview(page);
        await edit.waitFor({ state: 'hidden' });
        const provider = (await server.api('list')).providers.find(item => item.name === 'alpha');
        assert.equal(provider.codexmate_bridge === 'openai', enabled);
        assert.equal((await server.api('get-provider-key', { name: 'alpha' })).key, 'SYNTHETIC_PROVIDER_KEY');
    }

    await page.route('**/api', async route => {
        const payload = route.request().postDataJSON();
        if (payload.action === 'models' && payload.params.provider === 'alpha') {
            await route.fulfill({ json: { models: ['catalog-model'], source: 'catalog', remoteError: 'Request failed: 401' } });
        } else await route.continue();
    });
    for (const name of ['beta', 'alpha']) {
        await card(page, name).click();
        await commitPreview(page);
    }
    await page.locator('.config-template-hint').filter({ hasText: 'Request failed: 401' }).waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => window.codexTestVm().modelsSource), 'catalog');
    await page.unroute('**/api');
    for (const name of ['beta', 'alpha']) {
        await card(page, name).click();
        await commitPreview(page);
    }
    assert.equal(await page.evaluate(() => window.codexTestVm().codexModelsWarning), '');
    return { entry: 'desktop Codex controls', tierRoundTrip: true, effortRoundTrip: true, providerCancel: true, providerRoundTrip: true, budgetRoundTrip: true, nativeBeforeUnload: true, transformRoundTrip: true, catalogWarning: true };
}

async function verifyProbeEndpoints(server) {
    server.setProbeMode('html');
    const invalid = await server.api('config-health-check', { remote: true });
    assert.equal(invalid.remote.ok, false);
    assert.ok(invalid.issues.some(issue => issue.code === 'remote-model-probe-invalid-response'));
    server.setProbeMode('missing');
    const missing = await server.api('speed-test', { name: 'alpha' });
    assert.equal(missing.ok, false);
    assert.equal(missing.status, 404);
    server.setProbeMode('valid');
    const healthy = await server.api('config-health-check', { remote: true });
    assert.equal(healthy.remote.ok, true);
    const measured = await server.api('speed-test', { name: 'alpha' });
    assert.equal(measured.ok, true);
    assert.equal(measured.probe, 'model');
    return { entry: 'isolated HTTP endpoints', htmlRejected: true, generation404Rejected: true, validGenerationAccepted: true };
}

async function verifyDeletion(page, server) {
    await card(page, 'alpha').locator('button[title="删除"]').click();
    await commitPreview(page);
    await page.waitForFunction(() => {
        const vm = window.codexTestVm();
        return !vm.codexModelsLoading && !vm.providersList.some(provider => provider.name === 'alpha');
    });
    const status = await server.api('status');
    assert.notEqual(status.provider, 'alpha');
    const state = await page.evaluate(() => { const vm = window.codexTestVm(); return { provider: vm.currentProvider, models: [...vm.models], pending: vm.hasPendingCodexDraft() }; });
    assert.equal(state.provider, status.provider);
    assert.deepEqual(state.models, (await server.api('models', { provider: status.provider })).models);
    assert.ok(!state.models.includes('alpha-model'));
    assert.equal(state.pending, false);
    return { entry: 'active provider deletion', replacementModelsLoaded: true, noStaleDraft: true };
}

module.exports = { verifyBrowserActions, verifyProbeEndpoints, verifyDeletion };
