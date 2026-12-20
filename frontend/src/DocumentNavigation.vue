<script setup lang="ts">
import { computed } from 'vue'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Files } from '@lucide/vue'
import type { Summary } from './core/api'
import Modal from './Modal.vue'
import ToolButton from './ToolButton.vue'

const props = defineProps<{ documents: Summary[], currentId: string, disabledReason: string }>()
const choosing = defineModel<boolean>({ required: true })
const emit = defineEmits<{ open: [id: string] }>()
const current = computed(() => props.documents.findIndex(item => item.id === props.currentId))

function open(id: string) {
  choosing.value = false
  if (!props.disabledReason) emit('open', id)
}
</script>

<template>
  <div class="row navigation">
    <ToolButton class="outline" label="切换文书" hint="切换前自动保存草稿" :disabled-reason="disabledReason"
                @click="choosing = true"><Files />切换文书<ChevronDown /></ToolButton>
    <ToolButton class="icon" label="上一篇" hint="切换到上一篇文书"
                :disabled-reason="disabledReason || (current <= 0 ? '已是第一篇文书' : '')"
                @click="open(documents[current - 1].id)"><ChevronLeft /></ToolButton>
    <span>{{ current + 1 }} / {{ documents.length }}</span>
    <ToolButton class="icon" label="下一篇" hint="切换到下一篇文书"
                :disabled-reason="disabledReason || (current >= documents.length - 1 ? '已是最后一篇文书' : '')"
                @click="open(documents[current + 1].id)"><ChevronRight /></ToolButton>
    <Modal v-if="choosing" title="切换文书" @close="choosing = false">
      <p>切换前会自动保存当前草稿。</p>
      <button v-for="doc in documents" :key="doc.id" class="modal-choice" @click="open(doc.id)">
        <Check v-if="doc.id === currentId" />{{ doc.title }}<span class="push">{{ doc.submitted ? '已提交' : '未提交' }}</span>
      </button>
    </Modal>
  </div>
</template>

<style scoped>
.navigation { flex: none }
.navigation > span { white-space: nowrap }
</style>
