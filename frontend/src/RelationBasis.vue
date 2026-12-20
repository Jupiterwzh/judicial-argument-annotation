<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { BookOpen, ClipboardList } from '@lucide/vue'
import type { Item } from './core/annotations'
import type { RelationWorkbench } from './core/useRelations'
import { useLabelStyles } from './labelStyle'

const { w } = defineProps<{ w: RelationWorkbench }>()
const styles = useLabelStyles(w)
const source = ref(false)
const root = ref<HTMLElement>()
const names = computed(() => new Map(w.labels.map(l => [l.code, l.name])))
const candidates = computed(() => w.choices && new Set(w.choices.map(c => c.id)))
const segments = computed(() => {
  const { text, range } = w.doc!
  const points = Array.from(text)
  const parts: { start: number, text: string, item?: Item }[] = []
  let start = range.start
  function gap(end: number) {
    if (end > start) parts.push({ start, text: points.slice(start, end).join('') })
  }
  for (const item of w.items) {
    gap(item.start)
    parts.push({ start: item.start, text: item.text, item })
    start = item.end
  }
  gap(range.end)
  return parts
})

function classes(id: string) {
  return {
    selected: w.selectedIds.has(id),
    related: !candidates.value && w.related.has(id),
    unavailable: candidates.value && !candidates.value.has(id),
  }
}

function title(item: Item) {
  return [item.id, ...item.labels.map(code => names.value.get(code)), w.table.roles[item.id]].filter(Boolean).join('　')
}

function pick(item: Item | undefined, event: MouseEvent | KeyboardEvent) {
  if (item?.number) w.pick({ kind: 'P', id: item.id }, event.shiftKey)
}

function selectable(item?: Item) {
  return item?.number && (!candidates.value || candidates.value.has(item.id))
}

watch([() => w.selected, source], () => {
  const match = root.value?.querySelector(`[data-id="${w.selected?.id}"]`) ?? root.value?.querySelector('.related')
  const pane = match?.closest<HTMLElement>('.entries, .paper-scroll')
  if (!match || !pane) return
  // 窄屏下外层也可滚动，定位命题时须让论证图留在原位。
  const item = match.getBoundingClientRect()
  const view = pane.getBoundingClientRect()
  if (item.top < view.top) pane.scrollTop += item.top - view.top
  else if (item.bottom > view.bottom) pane.scrollTop += Math.min(item.top - view.top, item.bottom - view.bottom)
}, { flush: 'post' })
</script>

<template>
  <section ref="root" class="panel basis" aria-label="命题终版">
    <header class="row pane-head">
      <button :aria-pressed="!source" aria-label="命题列表" @click="source = false">
        <ClipboardList />命题列表<span class="count">{{ w.propositions.length }}</span>
      </button>
      <button :aria-pressed="source" @click="source = true"><BookOpen />原文</button>
    </header>
    <div v-if="source" class="paper-scroll">
      <div id="source" class="source-text"><span v-for="{ start, text, item } in segments" :key="start"
        :data-id="item?.id" :style="item && styles.get(item.label)"
        :data-number="item?.number ? item.id : item?.label"
        :role="selectable(item) ? 'button' : undefined" :tabindex="selectable(item) ? 0 : undefined"
        :aria-label="item?.number ? item.id + ' ' + text : undefined"
        :title="item && title(item)" :class="item && classes(item.id)"
        @click="pick(item, $event)" @keydown.enter.prevent="pick(item, $event)" @keydown.space.prevent="pick(item, $event)">{{ text }}</span></div>
    </div>
    <div v-else class="entries">
      <article v-for="p in w.propositions" :key="p.id" :class="classes(p.id)" :style="styles.get(p.label)">
        <button class="entry" :data-id="p.id" :disabled="!selectable(p)" @click="pick(p, $event)">
          <span class="row">
            <b class="badge">{{ p.id }}</b>
            <span class="tag" v-for="code in p.labels" :key="code">{{ names.get(code) }}</span>
            <span v-if="w.table.roles[p.id]" class="role push">{{ w.table.roles[p.id] }}</span>
          </span>
          <span class="excerpt">{{ p.text }}</span>
        </button>
      </article>
    </div>
  </section>
</template>

<style scoped>
.pane-head { padding: 0 12px; gap: 5px; color: var(--gray) }
.pane-head button { min-height: 36px; font-size: 15px; padding-inline: 7px }
.pane-head [aria-pressed=true] { color: var(--teal); font-weight: 600; background: var(--soft) }
.pane-head [aria-pressed=true] .count { color: var(--teal); background: white }
.entry { padding: 9px 12px }
.role { font-size: 12px; color: var(--teal); font-weight: 600 }
.source-text { padding: 14px 20px; font-size: 18px }
#source span[data-id]:not([role]) { cursor: text }
#source span.unavailable:not(.related,.selected):hover { box-shadow: none; border-color: transparent }
#source span:is(.selected,.related) { box-shadow: 0 0 0 2px var(--teal); box-decoration-break: clone }
article.related { border-color: var(--teal); background: #f8fcfb }
.unavailable:not(.related,.selected) { opacity: .54 }
@media (max-width: 960px) {
  .pane-head { padding: 0 6px }
  .entries { padding-inline: 6px }
  .entry { padding: 6px 9px }
}
</style>
