<script setup lang="ts">
import { computed } from 'vue'
import { ListPlus, Pencil, Trash2, X } from '@lucide/vue'
import { slotAt } from './core/arguments'
import type { RelationType, Row } from './core/relations'
import type { RelationWorkbench } from './core/useRelations'
import ToolButton from './ToolButton.vue'

const { w } = defineProps<{ w: RelationWorkbench }>()
// 编辑时选参会切换活动对象，冻结发起操作的工具栏以免折行变化挤动画布。
const selection = computed<{ row: Row, types: RelationType[], append: boolean } | undefined>(previous => {
  if (w.edit && !w.deleting) return previous
  if (w.active && !w.edit) return { row: w.active, types: w.outerTypes, append: w.canAppend(w.active) }
})
const selectedType = computed(() => w.doc!.types.find(t => t.code === selection.value?.row.type)!)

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
  <div v-if="selection" :inert="!!w.edit" class="row editing relation-tools" role="group" aria-label="选中关系">
    <i class="divider" />
    <b>{{ selection.row.id }}</b>
    <template v-if="!w.locked">
      <ToolButton class="icon" label="修改" hint="调整类型、方向或参数" @click="w.start('replace', [], w.active)">
        <Pencil />
      </ToolButton>
      <ToolButton v-if="selection.append" class="icon" label="添加成员"
                  hint="向当前关系添加一个成员" @click="append"><ListPlus /></ToolButton>
      <ToolButton v-for="t in selection.types" :key="t.code" :label="action(t)" :hint="t.description"
                  @click="w.start('add', [w.selected!], undefined, t.code)">
        <span class="full">{{ action(t) }}</span><span class="short">{{ t.name }}</span>
      </ToolButton>
      <i class="divider" />
      <ToolButton class="icon remove" label="删除" shortcut="Delete" hint="删除选中关系，影响其他关系时需确认"
                  :disabled-reason="w.operation ? '请等待当前操作完成' : ''"
                  @click="w.start('delete', [], w.active)"><Trash2 /></ToolButton>
    </template>
    <ToolButton class="icon" label="取消选中" shortcut="Esc" hint="清除关系选择" @click="w.select(null)"><X /></ToolButton>
  </div>
</template>

<style scoped>
.relation-tools { flex-wrap: wrap }
.relation-tools[inert] { opacity: .44 }
b { padding: 3px 7px; border-radius: 6px; font-size: 13px; color: var(--teal); background: var(--soft) }
.short { display: none }
@media (max-width: 1199px) {
  .divider:first-child { display: none }
}
@media (max-width: 480px) {
  .relation-tools { gap: 3px }
  .full { display: none }
  .short { display: inline }
  button:not(.icon) { padding-inline: 5px }
}
</style>
