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
      <a class="guide-home-link" :href="withBase('/')">返回首页 <span aria-hidden="true">↗</span></a>
    </template>
  </Layout>
</template>
