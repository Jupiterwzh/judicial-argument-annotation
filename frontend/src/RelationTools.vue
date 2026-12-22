<script setup lang="ts">
import type { Row } from './core/relations'
import { ListPlus, Pencil, Trash2, X } from '@lucide/vue'
import type { RelationWorkbench } from './core/useRelations'
import ToolButton from './ToolButton.vue'

const { w, row } = defineProps<{ w: RelationWorkbench; row: Row }>()

function append() {
  w.start('replace', [], row)
  w.setArgs([...row.args, null])
}
</script>

<template>
  <div :inert="!!w.edit" class="row relation-tools" role="group" aria-label="选中关系">
    <template v-if="!w.locked">
      <ToolButton
        class="icon"
        label="修改"
        hint="调整类型、方向或参数"
        @click="w.start('replace', [], row)"
      >
        <Pencil />
      </ToolButton>
      <ToolButton
        v-if="w.canAppend(row)"
        class="icon"
        label="添加成员"
        hint="向当前关系添加一个成员"
        @click="append"
        ><ListPlus
      /></ToolButton>
      <ToolButton
        class="icon remove"
        label="删除"
        shortcut="Delete"
        hint="删除选中关系，影响其他关系时需确认"
        :disabled-reason="w.operation ? '请等待当前操作完成' : ''"
        @click="w.start('delete', [], row)"
        ><Trash2
      /></ToolButton>
    </template>
    <ToolButton
      class="icon"
      label="取消选中"
      shortcut="Esc"
      hint="清除关系选择"
      @click="w.select(null)"
      ><X
    /></ToolButton>
  </div>
</template>

<style scoped>
.relation-tools {
  gap: inherit;
}
.relation-tools[inert] {
  opacity: 0.44;
}
</style>
