<script setup lang="ts">
import { computed } from 'vue'
import { Pencil, Plus, Trash2, X } from '@lucide/vue'
import { slotAt } from './core/arguments'
import type { RelationType } from './core/relations'
import type { RelationWorkbench } from './core/useRelations'
import ToolButton from './ToolButton.vue'

const { w } = defineProps<{ w: RelationWorkbench }>()
const selectedType = computed(() => w.doc!.types.find(t => t.code === w.active?.type)!)

function action(type: RelationType) {
  const inner = selectedType.value
  if (!type.ordered) return '与其他' + inner.name + type.name
  if (!slotAt(type, 0).relations.includes(inner.code)) return type.name + '这条' + inner.name
  return '用' + inner.name + type.name
}

function append() {
  w.start('replace', [], w.active)
  w.setArgs([...w.active!.args, null])
}
</script>

<template>
  <div v-if="w.active" class="row relation-tools" role="group" aria-label="选中关系">
    <b>{{ w.active.id }}</b>
    <template v-if="!w.locked">
      <ToolButton label="修改" hint="调整类型、方向或参数" @click="w.start('replace', [], w.active)">
        <Pencil />修改
      </ToolButton>
      <ToolButton v-if="w.active.args.length < (selectedType.max ?? Infinity)" label="添加成员"
                  hint="向当前关系添加一个成员" @click="append"><Plus />添加成员</ToolButton>
      <ToolButton v-for="t in w.outerTypes" :key="t.code" :label="action(t)" :hint="t.description"
                  @click="w.start('add', [w.selected!], undefined, t.code)">{{ action(t) }}</ToolButton>
      <ToolButton class="icon remove" label="删除" shortcut="Delete" hint="删除选中关系，影响其他关系时需确认"
                  :disabled-reason="w.operation ? '请等待当前操作完成' : ''"
                  @click="w.start('delete', [], w.active)"><Trash2 /></ToolButton>
    </template>
    <ToolButton class="icon" label="取消选中" shortcut="Esc" hint="清除关系选择" @click="w.select(null)"><X /></ToolButton>
  </div>
</template>

<style scoped>
.relation-tools { flex-wrap: wrap; gap: 3px; padding: 3px; border-radius: 7px; color: var(--teal); background: var(--soft) }
b { padding-inline: 7px; font-size: 13px }
button { padding-inline: 7px }
button:enabled:not([aria-disabled=true], .remove):hover { background: white }
.remove { color: #983624 }
@media (max-width: 1050px) {
  .relation-tools { font-size: 13px; gap: 1px }
  button { padding-inline: 5px }
}
@media (max-width: 440px) {
  button:not(.icon) :deep(svg) { display: none }
}
</style>
