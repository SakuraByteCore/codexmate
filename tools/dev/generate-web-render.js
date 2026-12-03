const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { compileWebUiTemplateToRenderScript } = require('../../web-ui/source-bundle.cjs');

function minifyWebUiRenderScript(source) {
    // Use the esbuild version already pinned by the documentation toolchain.
    const fromVitePress = createRequire(require.resolve('vitepress/package.json'));
    const fromVite = createRequire(fromVitePress.resolve('vite/package.json'));
    const { transformSync } = fromVite('esbuild');
    const prefix = 'window.__CODEXMATE_WEB_UI_RENDER__ = (() => {';
    const suffix = '\n})();\n';
    if (!source.startsWith(`${prefix}\n`) || !source.endsWith(suffix)) {
        throw new Error('Unexpected Web UI render wrapper');
    }
    // Keep compiler output in its original scope. Do not rewrite expressions,
    // property names or syntax targets: compact only whitespace and bindings.
    const body = source.slice(prefix.length, -suffix.length);
    const wrapper = 'function renderFactory()';
    const { code } = transformSync(`${wrapper}{${body}\n}`, {
        minifyWhitespace: true,
        minifyIdentifiers: true,
        keepNames: false,
        charset: 'utf8',
        legalComments: 'inline',
        target: 'esnext'
    });
    if (!code.startsWith(`${wrapper}{`) || !code.endsWith('}\n')) {
        throw new Error('Unexpected minified Web UI render wrapper');
    }
    return `${prefix}\n${code.slice(wrapper.length + 1, -2)}${suffix}`;
}

if (require.main === module) {
    const output = path.resolve(__dirname, '../../web-ui/res/web-ui-render.precompiled.js');
    fs.writeFileSync(output, minifyWebUiRenderScript(compileWebUiTemplateToRenderScript()));
}

module.exports = { minifyWebUiRenderScript };
