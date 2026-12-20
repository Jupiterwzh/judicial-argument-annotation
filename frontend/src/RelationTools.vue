<script setup lang="ts">
import { computed } from 'vue'
import { ListPlus, Pencil, Trash2, X } from '@lucide/vue'
import type { RelationWorkbench } from './core/useRelations'
import ToolButton from './ToolButton.vue'

const { w } = defineProps<{ w: RelationWorkbench }>()
const selection = computed(() => w.active && !w.deleting && { row: w.active, append: w.canAppend(w.active) })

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
      <i class="divider" />
      <ToolButton class="icon remove" label="删除" shortcut="Delete" hint="删除选中关系，影响其他关系时需确认"
                  :disabled-reason="w.operation ? '请等待当前操作完成' : ''"
                  @click="w.start('delete', [], w.active)"><Trash2 /></ToolButton>
    </template>
    <ToolButton class="icon" label="取消选中" shortcut="Esc" hint="清除关系选择" @click="w.select(null)"><X /></ToolButton>
  </div>
</template>

<style scoped>
.relation-tools { min-width: 0 }
.relation-tools[inert] { opacity: .44 }
b { overflow: hidden; text-overflow: ellipsis; padding: 3px 7px; border-radius: 6px; font-size: 13px; color: var(--teal); background: var(--soft) }
</style>
