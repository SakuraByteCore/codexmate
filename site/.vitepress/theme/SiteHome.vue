<script setup>
import { withBase } from 'vitepress';
</script>

<template>
  <main class="site-home">
    <section class="site-hero site-container" aria-labelledby="site-title">
      <div class="site-hero-copy">
        <h1 id="site-title">你的对话。<br>你的工具。<br><span>一个工作台。</span></h1>
        <p class="site-lead">本地查找、预览与导出 AI 编程会话。</p>
        <div class="site-actions">
          <a class="site-button site-button-primary" :href="withBase('/guide/quick-start')">开始使用 <span aria-hidden="true">↗</span></a>
          <a class="site-text-link" :href="withBase('/guide/sessions')">查看会话指南 <span aria-hidden="true">→</span></a>
        </div>
      </div>
      <div class="site-hero-art">
        <svg viewBox="0 0 580 450" role="img" aria-labelledby="workspace-art-title" xmlns="http://www.w3.org/2000/svg">
          <title id="workspace-art-title">不同工具的本地对话汇聚到同一工作台，并导出 Markdown 的示意图</title>
          <g fill="none" stroke="var(--site-ink)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M464 340c23 14 38 18 63 10m-9-7 11 5-6 11" />
            <path d="m504 73 5-13 5 13 13 5-13 5-5 13-5-13-13-5z" />
            <path d="M44 277c-9 3-13 11-9 17 4 6 12 7 17 2" />
            <rect x="65" y="105" width="452" height="264" rx="20" fill="var(--site-paper-soft)" />
            <path d="M66 153h450" />
            <circle cx="89" cy="129" r="4" /><circle cx="105" cy="129" r="4" /><circle cx="121" cy="129" r="4" />
            <path d="M213 154v214" />
            <path d="M234 256h256m-256 20h222m-222 20h245" stroke="var(--site-rule)" />
            <rect x="80" y="202" width="117" height="35" rx="9" fill="var(--site-accent-soft)" stroke="none" />
            <path d="m93 215 6 5-6 5m12 0h10" />
            <path d="m93 253 6 5-6 5m12 0h10m-17 20h11m-6-5v10" />
            <rect x="380" y="322" width="130" height="67" rx="13" fill="var(--site-paper)" />
            <path d="M397 341h33m-33 12h58m-58 12h44" />
            <path d="m474 344 8 8-8 8m8-8h-24" />
          </g>
          <g fill="var(--site-ink)" font-family="var(--vp-font-family-base)">
            <text x="221" y="137" font-size="13" font-weight="700">Codex Mate</text>
            <text x="89" y="184" font-size="11" fill="var(--site-muted)">会话来源</text>
            <text x="124" y="224" font-size="13" font-weight="700">Codex</text>
            <text x="124" y="263" font-size="13">Claude</text>
            <text x="124" y="301" font-size="13">Pi</text>
            <text x="236" y="187" font-size="11" fill="var(--site-muted)">项目 · 上周</text>
            <text x="236" y="221" font-size="19" font-weight="750">部署方案</text>
            <text x="444" y="378" font-size="11" fill="var(--site-muted)">.md</text>
          </g>
        </svg>
      </div>
    </section>

    <section class="site-tools site-container" aria-label="支持的工具">
      <ul><li>Codex</li><li>Claude Code</li><li>Gemini CLI</li><li>OpenCode</li><li>Pi</li></ul>
    </section>

    <section class="site-section site-container site-start" aria-labelledby="site-start-title">
      <div class="site-section-copy">
        <h2 id="site-start-title">会话管理</h2>
        <a class="site-text-link" :href="withBase('/guide/start-here')">认识 Codex Mate <span aria-hidden="true">→</span></a>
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
        <a class="site-text-link" :href="withBase('/guide/capabilities')">查看全部能力 <span aria-hidden="true">→</span></a>
      </div>
      <div class="site-feature-list">
        <a :href="withBase('/guide/web-ui')"><span class="site-feature-mark" aria-hidden="true">↔</span><h3>配置与模型</h3><span class="site-feature-arrow" aria-hidden="true">↗</span></a>
        <a :href="withBase('/guide/sessions')"><span class="site-feature-mark" aria-hidden="true">⌕</span><h3>会话与用量</h3><span class="site-feature-arrow" aria-hidden="true">↗</span></a>
        <a :href="withBase('/guide/skills-prompt')"><span class="site-feature-mark" aria-hidden="true">✳</span><h3>Skills 与提示词</h3><span class="site-feature-arrow" aria-hidden="true">↗</span></a>
        <a :href="withBase('/guide/tasks')"><span class="site-feature-mark" aria-hidden="true">↳</span><h3>多步任务</h3><span class="site-feature-arrow" aria-hidden="true">↗</span></a>
      </div>
    </section>

    <section class="site-local" aria-labelledby="site-local-title">
      <div class="site-container site-local-grid">
        <h2 id="site-local-title">本地运行</h2>
        <div class="site-local-copy"><p>Codex Mate 不是模型。模型调用由配置的 Provider 处理；Markdown 导出用于阅读和归档，不代表跨工具恢复完整状态。</p><a class="site-text-link" :href="withBase('/guide/limits')">了解设计边界 <span aria-hidden="true">→</span></a></div>
      </div>
    </section>

    <section class="site-section site-container site-install" aria-labelledby="site-install-title">
      <div class="site-section-copy"><h2 id="site-install-title">安装与启动</h2><a class="site-button site-button-primary" :href="withBase('/guide/quick-start')">查看安装指南 <span aria-hidden="true">↗</span></a></div>
      <div class="site-install-command"><pre aria-label="安装与启动命令"><code>npm install -g codexmate
codexmate run</code></pre><p>Windows · macOS · Linux · Node.js ≥ 14</p></div>
    </section>
  </main>
</template>
