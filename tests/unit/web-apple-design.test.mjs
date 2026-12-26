import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const postcss = require('postcss');
import { readBundledWebUiCss } from './helpers/web-ui-source.mjs';
const read = name => fs.readFileSync(new URL(`../../web-ui/${name}`, import.meta.url), 'utf8');
const material = postcss.parse(read('styles/apple-design.css'));

function declarations(selector) {
    const values = new Map();
    material.walkRules(selector, rule => rule.walkDecls(decl => values.set(decl.prop, decl.value)));
    return values;
}

function contrast(first, second) {
    const luminance = hex => {
        const channels = hex.match(/[a-f\d]{2}/gi).map(channel => Number.parseInt(channel, 16) / 255);
        const linear = channels.map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
        return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
    };
    const a = luminance(first), b = luminance(second);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

test('shared Apple material loads after all theme skins and bundles without imports', () => {
    const entry = read('styles.css');
    assert.ok(entry.trimEnd().endsWith("@import url('./styles/apple-design.css');"));
    const css = readBundledWebUiCss();
    assert.doesNotMatch(css, /@import\s+url\(['"]\.\//);
    assert.ok(css.includes('Shared material layer'));
    postcss.parse(css);
});

test('light and dark typography and accent fill meet AA on their actual surfaces', () => {
    for (const filename of ['styles/base-theme.css', 'styles/theme-dark-tokens.css']) {
        const tokens = new Map();
        for (const source of ['styles/base-theme.css', filename]) {
            postcss.parse(read(source)).walkDecls(decl => {
                if (decl.prop.startsWith('--color-')) tokens.set(decl.prop, decl.value);
            });
        }
        for (const surface of ['bg', 'surface', 'surface-alt', 'surface-elevated']) {
            for (const text of ['text-primary', 'text-secondary', 'text-tertiary', 'text-muted', 'brand-dark']) {
                assert.ok(contrast(tokens.get(`--color-${text}`), tokens.get(`--color-${surface}`)) >= 4.5, `${filename}: ${text} on ${surface}`);
            }
        }
        const fill = tokens.get('--color-accent-fill').startsWith('var(') ? tokens.get('--color-brand-dark') : tokens.get('--color-accent-fill');
        assert.ok(contrast('#FDFDFE', fill) >= 4.5, `${filename}: primary action label`);
        for (const role of ['success', 'error']) assert.ok(contrast('#FDFDFE', tokens.get(`--color-${role}-fill`)) >= 4.5, `${filename}: ${role} action label`);
    }
});

test('shared skins preserve stateful layout and use only purposeful materials', () => {
    assert.equal(declarations(':root .mode-content').get('animation'), 'none');
    assert.equal(declarations(':root .main-panel').get('overscroll-behavior-y'), 'contain');
    assert.equal(declarations(':root .side-rail').get('transition'), 'none');
    assert.equal(declarations(':root .form-input[readonly]').get('cursor'), 'text');
    assert.match(read('styles/apple-design.css'), /prefers-reduced-motion: reduce/);
    assert.match(read('styles/apple-design.css'), /prefers-reduced-transparency: reduce/);
    assert.match(read('styles/apple-design.css'), /prefers-contrast: more/);
    assert.match(read('styles/apple-design.css'), /forced-colors: active/);
    assert.match(read('styles/apple-design.css'), /@media \(hover: hover\) and \(pointer: fine\)/);
    assert.doesNotMatch(read('styles/apple-design.css'), /transition:\s*all|transition:[^;]*(?:width|height|padding)|linear-gradient|radial-gradient/);
});

test('viewport respects safe areas without disabling zoom or loading a new font', () => {
    const html = read('index.html');
    assert.match(html, /viewport-fit=cover/);
    assert.doesNotMatch(html, /user-scalable=no|maximum-scale=1|\/res\/geist\/index\.css/);
    assert.match(read('styles/base-theme.css'), /--font-family-body: -apple-system/);
    assert.match(read('styles/apple-design.css'), /safe-area-inset-bottom/);
    assert.match(read('styles/apple-design.css'), /height: 100dvh/);
});
