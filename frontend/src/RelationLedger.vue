<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ListTree, Trash2 } from '@lucide/vue'
import { expression, reading } from './core/relations'
import type { RelationWorkbench } from './core/useRelations'
import ToolButton from './ToolButton.vue'
import { revealInPane } from './revealInPane'

const { w } = defineProps<{ w: RelationWorkbench }>()
const entries = ref<HTMLElement>()
const types = computed(() => new Map(w.doc!.types.map((t) => [t.code, t])))
const candidates = computed(() => w.choices && new Set(w.choices.map((c) => c.id)))

watch(
  () => w.selected,
  () => {
    revealInPane(entries.value?.querySelector(`[data-id="${w.selected?.id}"]`))
  },
  { flush: 'post' },
)
</script>

<template>
  <section class="panel ledger" aria-label="关系列表">
    <header class="pane-head row"
      ><ListTree /><h2>关系列表</h2><span class="count">{{ w.table.rows.length }}</span></header
    >
    <div v-if="!w.table.rows.length" class="empty">暂无关系</div>
    <div v-else class="entries" ref="entries">
      <article
        v-for="row in w.table.rows"
        :key="row.id"
        :class="{
          selected: w.selectedIds.has(row.id),
          related: !candidates && w.related.has(row.id),
          unavailable: candidates && !candidates.has(row.id),
        }"
      >
        <ToolButton
          class="entry"
          :data-id="row.id"
          :disabled="candidates && !candidates.has(row.id)"
          @click="w.pick({ kind: 'R', id: row.id }, $event.shiftKey)"
        >
          <span class="row"
            ><b class="badge">{{ row.id }}</b
            >{{ types.get(row.type)?.name }}</span
          >
          <span class="formula">{{ expression(row) }}</span>
          <span
            v-if="w.active?.id === row.id && row.args.some((arg) => arg.kind === 'R')"
            class="formula expanded"
          >
            {{ expression(row, w.table.rows) }}
          </span>
          <template #hint>{{ reading(row, w.table.rows, w.doc!.types) }}</template>
        </ToolButton>
        <button
          v-if="!w.locked && !w.quick"
          class="icon remove"
          :aria-label="'删除 ' + row.id"
          :title="'删除 ' + row.id"
          :disabled="!!w.edit || !!w.operation"
          @click="$event.detail <= 1 && w.start('delete', [], row)"
          ><Trash2
        /></button>
      </article>
    </div>
  </section>
</template>

<style scoped>
.ledger {
  --tag: var(--teal);
  min-width: 0;
}
.pane-head {
  padding: 0 14px;
  gap: 7px;
}
.entries {
  padding: 5px 10px;
}
.entry {
  padding: 8px 10px;
}
.entry .row {
  color: var(--teal);
  font-weight: 600;
}
.related {
  border-color: var(--teal);
}
.unavailable:not(.related) {
  opacity: 0.55;
}
.formula {
  display: block;
  font:
    14px/1.5 Consolas,
    monospace;
  overflow-wrap: anywhere;
  white-space: normal;
}
.entry .formula {
  margin-top: 4px;
}
.expanded {
  color: var(--teal);
  font-weight: 600;
}
@media (max-width: 760px) {
  .ledger {
    flex: none;
    max-height: 46dvh;
  }
  .empty {
    min-height: 44px;
  }
}
</style>
