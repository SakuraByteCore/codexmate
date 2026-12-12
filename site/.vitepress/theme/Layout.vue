<script setup>
import DefaultTheme from 'vitepress/theme';
import { withBase } from 'vitepress';
import SiteHome from './SiteHome.vue';
const { Layout } = DefaultTheme;
</script>

<template>
  <Layout>
    <template #home-hero-before><SiteHome /></template>
    <template #doc-after>
      <a class="guide-home-link" :href="withBase('/')">返回首页 <svg class="site-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10" /></svg></a>
    </template>
  </Layout>
</template>
