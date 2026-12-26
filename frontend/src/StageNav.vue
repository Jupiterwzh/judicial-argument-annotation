<script setup lang="ts">
defineProps<{ relations?: boolean; adjudicating?: boolean }>()
</script>

<template>
  <nav class="stage row" aria-label="演示阶段">
    <a href="?" :aria-current="!relations && !adjudicating ? 'page' : undefined">命题标注</a>
    <a href="?stage=adjudication" :aria-current="adjudicating ? 'page' : undefined">命题裁定</a>
    <a href="?stage=relations" :aria-current="relations ? 'page' : undefined">关系标注</a>
  </nav>
</template>

<style scoped>
nav {
  align-self: stretch;
  gap: 6px;
}
a {
  display: grid;
  align-items: center;
  color: inherit;
  text-decoration: none;
  padding: 0 10px;
  white-space: nowrap;
}
a:hover {
  background: #ffffff14;
}
a[aria-current] {
  color: white;
  box-shadow: inset 0 -3px #76d6c3;
}
@media (max-width: 500px) {
  nav {
    gap: 2px;
    margin: 0;
  }
  a {
    padding: 0 4px;
  }
  :global(.mast strong) {
    display: none;
  }
}
</style>
