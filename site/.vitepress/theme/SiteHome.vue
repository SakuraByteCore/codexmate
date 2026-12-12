<script setup>
import { withBase } from 'vitepress';

const SESSION_BROWSER_SOURCES = ['Codex', 'Claude Code', 'Gemini CLI', 'CodeBuddy Code', 'WorkBuddy AI', 'Pi', 'OpenCode', 'Zed'];
const WORKSPACE_SOURCE_ROW_TOP = 202;
const WORKSPACE_SOURCE_ROW_STEP = 38;
</script>

<template>
  <main class="site-home">
    <section class="site-hero site-container" aria-labelledby="site-title">
      <div class="site-hero-copy">
        <h1 id="site-title">你的对话。<br>你的工具。<br><span>一个工作台。</span></h1>
        <p class="site-lead">本地查找、预览与导出 AI 编程会话。</p>
        <div class="site-actions">
          <a class="site-button site-button-primary" :href="withBase('/guide/quick-start')">开始使用 <svg class="site-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10" /></svg></a>
          <a class="site-text-link" :href="withBase('/guide/sessions')">查看会话指南 <svg class="site-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6" /></svg></a>
        </div>
      </div>
      <div class="site-hero-art">
        <svg viewBox="0 0 580 564" role="img" aria-labelledby="workspace-art-title" xmlns="http://www.w3.org/2000/svg">
          <title id="workspace-art-title">Codex、Claude Code、Gemini CLI、CodeBuddy Code、WorkBuddy AI、Pi、OpenCode、Zed 的会话浏览与 Markdown 导出示意图</title>
          <g fill="none" stroke="var(--site-ink)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
            <path d="m504 73 5-13 5 13 13 5-13 5-5 13-5-13-13-5z" />
            <path d="M44 277c-9 3-13 11-9 17 4 6 12 7 17 2" />
            <rect data-region="workspace-window" x="65" y="105" width="488" height="418" rx="20" fill="var(--site-paper-soft)" />
            <path data-region="workspace-header-divider" d="M66 153h486" />
            <circle cx="89" cy="129" r="4" /><circle cx="105" cy="129" r="4" /><circle cx="121" cy="129" r="4" />
            <path data-region="workspace-source-divider" d="M263 153v370" />
            <path d="M284 313h242m-242 20h210m-210 20h232" stroke="var(--site-rule)" />
            <path data-region="workspace-flow" d="M336 365c0 22 16 36 34 36m-8-7 9 7-9 7" />
            <rect data-region="workspace-export" x="380" y="379" width="130" height="67" rx="13" fill="var(--site-paper)" />
            <path d="M397 398h33m-33 12h58m-58 12h44" />
            <path d="m474 401 8 8-8 8m8-8h-24" />
          </g>
          <g data-region="workspace-sources" font-family="var(--vp-font-family-base)">
            <g
              v-for="(source, index) in SESSION_BROWSER_SOURCES"
              :key="source"
              :data-source="source"
              :transform="`translate(0, ${WORKSPACE_SOURCE_ROW_TOP + index * WORKSPACE_SOURCE_ROW_STEP})`">
              <rect
                data-region="workspace-source-row" x="80" y="0" width="167" height="35" rx="9"
                :fill="index === 0 ? 'var(--site-accent-soft)' : 'none'"
                :stroke="index === 0 ? 'var(--site-accent)' : 'var(--site-rule)'"
                stroke-width="1.5" />
              <path d="m93 13 6 5-6 5m12 0h10" fill="none" stroke="var(--site-ink)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
              <text x="124" y="22" font-size="13" :font-weight="index === 0 ? 700 : 400" fill="var(--site-ink)" stroke="none">{{ source }}</text>
            </g>
          </g>
          <g fill="var(--site-ink)" font-family="var(--vp-font-family-base)">
            <text data-region="workspace-title" x="221" y="137" font-size="13" font-weight="700">Codex Mate</text>
            <text data-region="workspace-source-title" x="89" y="184" font-size="11" fill="var(--site-muted)">会话浏览</text>
            <text data-region="workspace-conversation-meta" x="284" y="244" font-size="11" fill="var(--site-muted)">项目 · 上周</text>
            <text data-region="workspace-conversation-title" x="284" y="278" font-size="19" font-weight="750">部署方案</text>
            <text data-region="workspace-export-label" x="444" y="435" font-size="11" fill="var(--site-muted)">.md</text>
          </g>
        </svg>
      </div>
    </section>

    <section class="site-section site-container site-start" aria-labelledby="site-start-title">
      <div class="site-section-copy">
        <h2 id="site-start-title">会话管理</h2>
        <a class="site-text-link" :href="withBase('/guide/start-here')">认识 Codex Mate <svg class="site-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6" /></svg></a>
      </div>
      <ol class="site-steps">
        <li><span class="site-step-number">01</span><h3>查找</h3></li>
        <li><span class="site-step-number">02</span><h3>预览</h3></li>
        <li><span class="site-step-number">03</span><h3>导出</h3></li>
      </ol>
    </section>

    <section id="features" class="site-section site-container" aria-labelledby="site-features-title">
      <div class="site-section-heading">
        <h2 id="site-features-title">功能</h2>
        <a class="site-text-link" :href="withBase('/guide/capabilities')">查看全部能力 <svg class="site-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6" /></svg></a>
      </div>
      <div class="site-feature-list">
        <a :href="withBase('/guide/web-ui')">
          <svg class="site-feature-mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M5 10h22m-6-6 6 6-6 6M27 22H5m6-6-6 6 6 6" /></svg>
          <h3>配置与模型</h3><svg class="site-arrow site-feature-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10" /></svg>
        </a>
        <a :href="withBase('/guide/sessions')">
          <svg class="site-feature-mark" viewBox="0 0 32 32" aria-hidden="true"><circle cx="14" cy="14" r="8" /><path d="m20 20 7 7" /></svg>
          <h3>会话与用量</h3><svg class="site-arrow site-feature-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10" /></svg>
        </a>
        <a :href="withBase('/guide/skills-prompt')">
          <svg class="site-feature-mark" viewBox="0 0 32 32" aria-hidden="true"><path d="m16 3 3 9 9 4-9 4-3 9-3-9-9-4 9-4z" /></svg>
          <h3>Skills 与提示词</h3><svg class="site-arrow site-feature-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10" /></svg>
        </a>
        <a :href="withBase('/guide/tasks')">
          <svg class="site-feature-mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M5 6v13q0 5 5 5h17m-6-6 6 6-6 6" /></svg>
          <h3>多步任务</h3><svg class="site-arrow site-feature-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10" /></svg>
        </a>
      </div>
    </section>

    <section class="site-local" aria-labelledby="site-local-title">
      <div class="site-container site-local-grid">
        <h2 id="site-local-title">本地运行</h2>
        <div class="site-local-copy"><p>Codex Mate 不是模型。模型调用由配置的 Provider 处理；Markdown 导出用于阅读和归档，不代表跨工具恢复完整状态。</p><a class="site-text-link" :href="withBase('/guide/limits')">了解设计边界 <svg class="site-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6" /></svg></a></div>
      </div>
    </section>

    <section class="site-section site-container site-install" aria-labelledby="site-install-title">
      <div class="site-section-copy"><h2 id="site-install-title">安装与启动</h2><a class="site-button site-button-primary" :href="withBase('/guide/quick-start')">查看安装指南 <svg class="site-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10" /></svg></a></div>
      <div class="site-install-command"><pre aria-label="安装与启动命令"><code>npm install -g codexmate
codexmate run</code></pre><p>Windows · macOS · Linux · Node.js ≥ 14</p></div>
    </section>
  </main>
</template>
