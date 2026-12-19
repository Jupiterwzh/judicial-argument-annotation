<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ChevronDown, ChevronUp, ListTree, Pencil, Plus, Trash2, X } from '@lucide/vue'
import { expression, reading, type RelationType } from './core/relations'
import type { RelationWorkbench } from './core/useRelations'
import { slotAt } from './core/arguments'

const { w } = defineProps<{ w: RelationWorkbench }>()
const expanded = ref(false)
const entries = ref<HTMLElement>()
const types = computed(() => new Map(w.doc!.types.map(t => [t.code, t])))
const active = computed(() => w.table.rows.find(r => r.id === w.selected?.id))
const meaning = computed(() => active.value && reading(active.value, w.table.rows, w.doc!.types))
const selectedType = computed(() => active.value && types.value.get(active.value.type))
const candidates = computed(() => w.choices && new Set(w.choices.map(c => c.id)))
const canAppend = computed(() => selectedType.value && active.value!.args.length < (selectedType.value.max ?? Infinity))

function action(type: RelationType) {
  const inner = selectedType.value!
  if (!type.ordered) return '与其他' + inner.name + type.name
  if (type.ordered && !slotAt(type, 0).relations.includes(inner.code)) return type.name + '这条' + inner.name
  return '用' + inner.name + type.name
}

function append() {
  w.start('replace', [], active.value)
  w.setArgs([...active.value!.args, null])
}

watch([() => w.selected, expanded], () => {
  entries.value?.querySelector('.selected')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}, { flush: 'post' })
</script>

<template>
  <section class="panel ledger" :class="{ expanded }" aria-label="关系列表">
    <div class="ledger-head row">
      <div class="heading row"><ListTree /><h2>关系列表</h2><span class="count">{{ w.table.rows.length }}</span></div>
      <span v-if="!w.table.rows.length" class="muted">暂无关系</span>
      <button v-else class="push" :aria-expanded="expanded" :aria-label="expanded ? '收起关系列表' : '展开关系列表'"
              @click="expanded = !expanded">
        {{ expanded ? '收起' : '展开' }}<ChevronDown v-if="expanded" /><ChevronUp v-else />
      </button>
    </div>
    <div v-if="w.table.rows.length" class="entries" ref="entries">
      <article v-for="row in w.table.rows" :key="row.id"
               :class="{ selected: active?.id === row.id, related: w.related.has(row.id),
                         unavailable: candidates && !candidates.has(row.id) }">
        <button class="entry" :data-id="row.id" :title="expression(row, w.table.rows)"
                @click="w.pick({ kind: 'R', id: row.id })">
          <b class="badge">{{ row.id }}</b>{{ types.get(row.type)?.name }}
          <span class="formula">{{ expression(row) }}</span>
        </button>
      </article>
    </div>
    <div v-if="active && !w.edit" class="row actions">
      <div class="reading">
        <span>{{ meaning }}</span>
        <strong class="formula">{{ expression(active, w.table.rows) }}</strong>
      </div>
      <template v-if="!w.locked">
        <button v-if="canAppend" @click="append"><Plus />添加成员</button>
        <button v-for="t in w.outerTypes" :key="t.code" :title="t.description"
                @click="w.start('add', [w.selected!], undefined, t.code)">{{ action(t) }}</button>
        <button class="push" @click="w.start('replace', [], active)"><Pencil />修改</button>
        <button class="remove" @click="w.start('delete', [], active)"><Trash2 />删除</button>
      </template>
      <button class="icon" aria-label="取消选中" @click="w.select(null)"><X /></button>
    </div>
  </section>
</template>

<style scoped>
.ledger { --tag: var(--teal); max-height: max(178px, 36%); min-height: 0; flex: none }
.ledger.expanded { max-height: 48% }
.ledger-head { padding: 4px 12px; min-height: 42px; gap: 7px; color: var(--teal) }
.heading { gap: 7px; color: var(--teal); white-space: nowrap }
h2 { font-size: 15px }
.muted { color: var(--gray); font-size: 13px; margin-left: 8px }
.entries { flex: auto; display: flex; padding: 0 12px 8px; gap: 7px; min-height: 46px }
article { flex: none; margin: 0; scroll-margin: 4px; max-width: 100% }
article, .entry, .actions button { font-size: 13px }
.entry { display: flex; justify-content: start; padding: 4px 8px; gap: 6px }
.related { border-color: var(--teal) }
.unavailable:not(.related) { opacity: .55 }
.formula { font: 14px/1.5 Consolas, monospace; overflow-wrap: anywhere }
.ledger:not(.expanded) .entry .formula { overflow: hidden; text-overflow: ellipsis }
.expanded .entries { flex-direction: column; gap: 3px }
.expanded .entry .formula { white-space: normal }
.actions { flex: none; flex-wrap: wrap; gap: 2px; background: var(--soft); padding: 6px 8px; color: var(--teal);
  overflow: auto; max-height: 124px; scrollbar-width: thin }
.reading { display: grid; flex: 1 1 240px; min-width: 0; padding: 0 5px; color: var(--ink); overflow-wrap: anywhere }
.reading strong { color: var(--teal); font-weight: 600 }
.actions button { padding-inline: 6px; background: white }
.actions button:hover { border-color: currentColor }
.actions .remove { color: #983624 }
.actions .icon { background: transparent }
.ledger:not(.expanded) { display: grid; align-items: center; grid-template-columns: auto minmax(0,1fr) auto }
.ledger:not(.expanded) .ledger-head { display: contents }
.ledger:not(.expanded) .heading { padding: 10px 12px }
.ledger:not(.expanded) .ledger-head button { grid-area: 1 / 3; margin-inline: 4px; color: var(--teal) }
.ledger:not(.expanded) .entries { grid-area: 1 / 2; padding: 6px 0 }
.ledger:not(.expanded) .actions { grid-column: 1 / -1 }
@media (max-width: 825px) {
  .ledger { max-height: none }
  .ledger.expanded { max-height: 40dvh }
}
@media (max-width: 500px) {
  .ledger:not(.expanded) .heading { padding-inline: 6px }
  .ledger:not(.expanded) .heading svg { display: none }
  .ledger:not(.expanded) .ledger-head button { padding-inline: 3px }
}
</style>
