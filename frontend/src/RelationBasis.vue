<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { BookOpen, ClipboardList } from '@lucide/vue'
import { sourceSegments, type Item } from './core/annotations'
import type { RelationWorkbench } from './core/useRelations'
import { useLabelStyles } from './labelStyle'
import { revealInPane } from './revealInPane'

const { w } = defineProps<{ w: RelationWorkbench }>()
const styles = useLabelStyles(w)
const source = ref(false)
const full = ref(false)
const root = ref<HTMLElement>()
const names = computed(() => new Map(w.labels.map((l) => [l.code, l.name])))
const candidates = computed(() => w.choices && new Set(w.choices.map((c) => c.id)))
const segments = computed(() => {
  const { text, range } = w.doc!
  return sourceSegments(text, range, w.items, full.value)
})

function classes(id: string) {
  return {
    selected: w.selectedIds.has(id),
    related: !candidates.value && w.related.has(id),
    unavailable: candidates.value && !candidates.value.has(id),
  }
}

function title(item: Item) {
  return [item.id, names.value.get(item.label), w.table.roles[item.id]].filter(Boolean).join('　')
}

function pick(item: Item | undefined, event: MouseEvent | KeyboardEvent) {
  if (item?.number) w.pick({ kind: 'P', id: item.id }, event.shiftKey)
}

function selectable(item?: Item) {
  return item?.number && (!candidates.value || candidates.value.has(item.id))
}

watch(
  [() => w.selected, source, full],
  () => {
    const match =
      root.value?.querySelector(`[data-id="${w.selected?.id}"]`) ??
      root.value?.querySelector('.related')
    revealInPane(match)
  },
  { flush: 'post' },
)
</script>

<template>
  <section ref="root" class="panel basis" aria-label="命题终版">
    <header class="row pane-head">
      <button :aria-pressed="!source" aria-label="命题列表" @click="source = false">
        <ClipboardList />命题列表<span class="count">{{ w.propositions.length }}</span>
      </button>
      <button :aria-pressed="source" @click="source = true"><BookOpen />原文</button>
      <label v-if="source" class="full-toggle row push">
        <input type="checkbox" v-model="full" />显示全文
      </label>
    </header>
    <div v-if="source" class="paper-scroll">
      <div class="paper">
        <h1>{{ w.doc!.title }}</h1>
        <div id="source" class="source-text" :class="{ full }"
          ><span
            v-for="{ start, text, item, outside } in segments"
            :key="start"
            :data-id="item?.id"
            :style="item && styles.get(item.label)"
            :data-number="item?.number ? item.id : item?.label"
            :role="selectable(item) ? 'button' : undefined"
            :tabindex="selectable(item) ? 0 : undefined"
            :aria-label="item?.number ? item.id + ' ' + text : undefined"
            :title="item && title(item)"
            :class="item ? classes(item.id) : { outside }"
            @click="pick(item, $event)"
            @keydown.enter.prevent="pick(item, $event)"
            @keydown.space.prevent="pick(item, $event)"
            >{{ text }}</span
          ></div
        >
      </div>
    </div>
    <div v-else class="entries">
      <article
        v-for="p in w.propositions"
        :key="p.id"
        :class="classes(p.id)"
        :style="styles.get(p.label)"
      >
        <button class="entry" :data-id="p.id" :disabled="!selectable(p)" @click="pick(p, $event)">
          <span class="row">
            <b class="badge">{{ p.id }}</b>
            <span class="tag">{{ p.label }} {{ names.get(p.label) }}</span>
            <span v-if="w.table.roles[p.id]" class="role push">{{ w.table.roles[p.id] }}</span>
          </span>
          <span class="excerpt">{{ p.text }}</span>
        </button>
      </article>
    </div>
  </section>
</template>

<style scoped>
.pane-head {
  padding: 0 12px;
  gap: 5px;
  color: var(--gray);
  flex-wrap: wrap;
}
.pane-head button {
  min-height: 36px;
  font-size: 15px;
  padding-inline: 7px;
}
.pane-head [aria-pressed='true'] {
  color: var(--teal);
  font-weight: 600;
  background: var(--soft);
}
.pane-head [aria-pressed='true'] .count {
  color: var(--teal);
  background: white;
}
.entry {
  padding: 9px 12px;
}
.role {
  font-size: 12px;
  color: var(--teal);
  font-weight: 600;
}
.paper {
  padding: 18px 20px;
}
.paper h1 {
  font-size: 21px;
  margin-bottom: 14px;
  overflow-wrap: anywhere;
}
.source-text {
  font-size: 18px;
}
#source span[data-id]:not([role]) {
  cursor: text;
}
#source span.unavailable:not(.related, .selected):hover {
  box-shadow: none;
  border-color: transparent;
}
#source span:is(.selected, .related) {
  box-shadow: 0 0 0 2px var(--teal);
  box-decoration-break: clone;
}
article.related {
  border-color: var(--teal);
  background: #f8fcfb;
}
.unavailable:not(.related, .selected) {
  opacity: 0.54;
}
@media (max-width: 960px) {
  .pane-head {
    padding: 0 6px;
  }
  .entries {
    padding-inline: 6px;
  }
  .entry {
    padding: 6px 9px;
  }
}
</style>
