import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs';
import { parse, compileTemplate } from '@vue/compiler-sfc';
import postcss from 'postcss';
import { createSessionComputed } from '../../web-ui/modules/app.computed.session.mjs';
import { DICT } from '../../web-ui/modules/i18n.dict.mjs';

const read = file => fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

test('site uses the reference-inspired home without replacing its documentation engine', () => {
  const home = read('site/.vitepress/theme/SiteHome.vue');
  const layout = read('site/.vitepress/theme/Layout.vue');
  for (const [name, source] of [['SiteHome.vue', home], ['Layout.vue', layout]]) {
    const { descriptor, errors } = parse(source, { filename: name });
    assert.deepEqual(errors, []);
    const compiled = compileTemplate({ source: descriptor.template.content, filename: name, id: name });
    assert.deepEqual(compiled.errors, []);
  }
  assert.equal((home.match(/<h1\b/g) || []).length, 1);
  assert.match(home, /一个工作台/);
  assert.match(home, /role="img" aria-labelledby="workspace-art-title"/);
  assert.match(home, /npm install -g codexmate/);
  assert.match(home, /不代表跨工具恢复完整状态/);
  assert.match(layout, /DefaultTheme/);
  assert.match(layout, /#home-hero-before/);
  assert.match(layout, /withBase\('\/'\)/);
  assert.doesNotMatch(layout, /CHAPTERS|book-nav-bottom|placeholder/);
});

test('site links keep deployment base and remaining chapters without the architecture section', () => {
  const home = read('site/.vitepress/theme/SiteHome.vue');
  const config = read('site/.vitepress/config.js');
  assert.doesNotMatch(home, /href="\/guide\//);
  for (const chapter of ['quick-start', 'sessions', 'start-here', 'capabilities', 'web-ui', 'skills-prompt', 'tasks', 'limits']) {
    assert.ok(home.includes(`withBase('/guide/${chapter}')`), chapter);
  }
  for (const chapter of ['start-here', 'capabilities', 'quick-start', 'workflow', 'web-ui', 'sessions', 'skills-prompt', 'tasks', 'limits', 'github-pages']) {
    assert.ok(config.includes(`/guide/${chapter}`), chapter);
  }
  assert.match(config, /VITEPRESS_BASE \|\| "\/codexmate\/"/);
  assert.match(config, /srcExclude: \['guide\/architecture\.md'\]/);
  assert.doesNotMatch(config, /link: ['"]\/guide\/architecture['"]/);
  assert.doesNotMatch(read('site/guide/capabilities.md'), /架构总览|\/guide\/architecture/);
});

test('site theme retains dark mode, responsive layout and readable document controls', () => {
  const css = read('site/.vitepress/theme/style.css');
  assert.ok(postcss.parse(css).nodes.length);
  assert.match(css, /--site-paper: #f2ebdd/);
  assert.match(css, /--site-ink: #26231f/);
  assert.match(css, /\.dark \{/);
  assert.match(css, /@media \(max-width: 639px\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /\.site-home a:focus-visible/);
  assert.match(css, /button\.copy \{ width: 44px; height: 44px/);
  assert.doesNotMatch(css, /book-nav-bottom|VPFeatures|background-clip/);
  postcss.parse(css).walkDecls('box-shadow', declaration => assert.equal(declaration.value, 'none'));
});

test('local boundary guidance stays readable on the deeper paper tone', () => {
  const css = read('site/.vitepress/theme/style.css');
  assert.match(css, /\.site-local-copy p \{ color: var\(--vp-c-text-2\)/);
  const root = postcss.parse(css).nodes.find(node => node.selector === ':root');
  const tokens = new Map(root.nodes.map(node => [node.prop, node.value]));
  const luminance = token => tokens.get(token).slice(1).match(/../g)
    .map(hex => parseInt(hex, 16) / 255)
    .map(channel => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
    .reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
  const foreground = luminance('--vp-c-text-2');
  const background = luminance('--site-paper-deep');
  const ratio = (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
  assert.ok(ratio >= 4.5, `boundary guidance contrast: ${ratio}`);
});

test('site removes promotional descriptions but retains essential guidance and actions', () => {
  const home = read('site/.vitepress/theme/SiteHome.vue');
  const css = read('site/.vitepress/theme/style.css');
  assert.equal((home.match(/<p\b/g) || []).length, 3);
  assert.doesNotMatch(home, /site-eyebrow|site-small|site-command-comment|不必从头开始|少切几个窗口|重新派上用场/);
  assert.doesNotMatch(css, /site-eyebrow|site-small|site-command-comment|\.site-feature-list p|\.site-steps p/);
  assert.match(home, /本地查找、预览与导出 AI 编程会话/);
  assert.match(home, /Codex Mate 不是模型/);
  assert.match(home, /模型调用由配置的 Provider 处理/);
  assert.match(home, /不代表跨工具恢复完整状态/);
  assert.match(home, /npm install -g codexmate\ncodexmate run/);
  assert.match(home, /Node\.js ≥ 14/);
  for (const heading of ['会话管理', '功能', '本地运行', '安装与启动']) {
    assert.ok(home.includes(`>${heading}</h2>`), heading);
  }
  assert.equal((home.match(/:href="withBase\(/g) || []).length, 10);
});

test('workspace illustration draws all sources and keeps rows and export inside its window', () => {
  const home = read('site/.vitepress/theme/SiteHome.vue');
  const setup = parse(home).descriptor.scriptSetup.content;
  const sourceList = setup.match(/const SESSION_BROWSER_SOURCES = \[(.*?)\]/)[1];
  const sources = [...sourceList.matchAll(/'([^']+)'/g)].map(match => match[1]);
  const options = createSessionComputed().sessionSourceOptions.call({ t: key => DICT.en[key] })
    .filter(option => option.value !== 'all');
  const indexedSources = [...read('lib/session-search-index.js').match(/const SOURCES = \[(.*?)\]/)[1]
    .matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.equal(options.length, 8);
  assert.deepEqual(sources, options.map(option => option.label));
  assert.deepEqual(options.map(option => option.value), indexedSources);
  assert.equal((home.match(/in SESSION_BROWSER_SOURCES/g) || []).length, 1);
  assert.match(home, /data-region="workspace-source-title"[^>]*>会话浏览<\/text>/);
  assert.doesNotMatch(home, /site-tools/);
  assert.doesNotMatch(read('site/.vitepress/theme/style.css'), /\.site-tools\b/);
  assert.match(home, /:data-source="source"/);
  assert.doesNotMatch(home, /clipPath|textLength|lengthAdjust/);
  const rectangles = Object.fromEntries([...home.matchAll(/<rect\s+data-region="(workspace-(?:window|export|source-row))"([^>]+)>/g)].map(match => {
    const dimensions = Object.fromEntries([...match[2].matchAll(/\b(x|y|width|height)="(\d+)"/g)].map(attribute => [attribute[1], Number(attribute[2])]));
    return [match[1], dimensions];
  }));
  const window = rectangles['workspace-window'];
  const card = rectangles['workspace-export'];
  const row = rectangles['workspace-source-row'];
  const rowTop = Number(setup.match(/WORKSPACE_SOURCE_ROW_TOP = (\d+)/)[1]);
  const rowStep = Number(setup.match(/WORKSPACE_SOURCE_ROW_STEP = (\d+)/)[1]);
  assert.ok(card.x >= window.x && card.y >= window.y);
  assert.ok(card.x + card.width <= window.x + window.width);
  assert.ok(card.y + card.height <= window.y + window.height);
  for (const [index, source] of sources.entries()) {
    const top = rowTop + index * rowStep;
    assert.ok(row.x >= window.x && row.x + row.width <= window.x + window.width, source);
    assert.ok(top >= window.y && top + row.height <= window.y + window.height, source);
  }
});

test('site shares reference typography, ink actions and locally hosted font across pages', () => {
  const css = postcss.parse(read('site/.vitepress/theme/style.css'));
  const declarations = selector => new Map(css.nodes.find(node => node.selector === selector).nodes.map(node => [node.prop, node.value]));
  const root = declarations(':root');
  const hero = declarations('.site-hero h1');
  const section = declarations('.site-home h2');
  const action = declarations('.site-button');
  const primary = declarations('.site-button-primary');
  const face = css.nodes.find(node => node.type === 'atrule' && node.name === 'font-face');
  const font = new Map(face.nodes.map(node => [node.prop, node.value]));
  assert.match(root.get('--vp-font-family-base'), /^'Nunito Variable', ui-rounded, system-ui/);
  assert.equal(root.get('--vp-nav-height'), '84px');
  assert.equal(root.get('--vp-c-default-soft'), 'var(--site-paper-soft)');
  assert.equal(root.get('--vp-code-bg'), 'var(--site-paper-soft)');
  assert.equal(hero.get('font-size'), '60px');
  assert.equal(hero.get('line-height'), '66px');
  assert.equal(section.get('font-size'), '36px');
  assert.equal(section.get('line-height'), '40px');
  assert.equal(action.get('font-weight'), '800');
  assert.equal(action.get('min-height'), '54px');
  assert.equal(action.get('border'), '3px solid transparent');
  assert.equal(primary.get('background'), 'var(--site-ink)');
  assert.equal(font.get('font-family'), "'Nunito Variable'");
  assert.equal(font.get('font-weight'), '200 1000');
  assert.match(font.get('src'), /nunito-latin-variable\.woff2/);
  const bytes = fs.readFileSync(new URL('../../site/public/fonts/nunito-latin-variable.woff2', import.meta.url));
  assert.equal(bytes.toString('ascii', 0, 4), 'wOF2');
  assert.equal(bytes.readUInt32BE(8), bytes.length);
  assert.match(read('site/public/fonts/OFL.txt'), /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(read('site/.vitepress/config.js'), /href: `\$\{base\}fonts\/nunito-latin-variable\.woff2`/);
  const home = read('site/.vitepress/theme/SiteHome.vue');
  assert.doesNotMatch(home, /[↗→↔⌕✳↳]/);
  assert.equal((home.match(/<svg class="site-feature-mark"/g) || []).length, 4);
  assert.equal((home.match(/<svg class="site-arrow(?: site-feature-arrow)?"/g) || []).length, 10);
  for (const icon of home.matchAll(/<svg class="site-(?:arrow|feature-mark)[^"]*"[^>]*>/g)) {
    assert.match(icon[0], /aria-hidden="true"/);
  }
  assert.match(read('site/.vitepress/theme/Layout.vue'), /返回首页 <svg class="site-arrow"/);
});
