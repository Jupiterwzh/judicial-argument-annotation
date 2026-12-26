<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Files } from '@lucide/vue'
import type { Summary } from './core/api'
import ToolButton from './ToolButton.vue'

const props = defineProps<{
  documents: Summary[]
  currentId: string
  disabledReason: string
  adjudicating?: boolean
}>()
const choosing = defineModel<boolean>({ required: true })
const emit = defineEmits<{ open: [id: string] }>()
const current = computed(() => props.documents.findIndex((item) => item.id === props.currentId))
const picker = ref<HTMLElement>()
const list = ref<HTMLElement>()
const listId = useId()

function focusOption(index: number) {
  const option = list.value?.children[index] as HTMLElement | undefined
  option?.focus({ preventScroll: true })
  option?.scrollIntoView({ block: 'nearest' })
}

function close() {
  if (!choosing.value) return
  choosing.value = false
  picker.value?.querySelector('button')?.focus({ preventScroll: true })
}

watch(
  choosing,
  (shown, _, cleanup) => {
    if (!shown) return
    focusOption(current.value)
    const dismiss = (event: Event) => {
      if (!picker.value?.contains(event.target as Node)) choosing.value = false
    }
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss)
    cleanup(() => {
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss)
    })
  },
  { flush: 'post' },
)

function open(id: string) {
  close()
  if (!props.disabledReason) emit('open', id)
}
</script>

<template>
  <div class="row navigation">
    <div ref="picker" class="picker">
      <ToolButton
        class="outline"
        label="切换文书"
        hint="切换前自动保存草稿"
        :disabled-reason="disabledReason"
        aria-haspopup="listbox"
        :aria-expanded="choosing"
        :aria-controls="choosing ? listId : undefined"
        @click="choosing = !choosing"
        @keydown.down.prevent="!disabledReason && (choosing = true)"
      >
        <Files />切换文书<ChevronDown class="chevron" />
      </ToolButton>
      <div
        v-if="choosing"
        ref="list"
        :id="listId"
        role="listbox"
        aria-label="切换文书"
        @keydown.esc.stop.prevent="close"
        @keydown.home.prevent="focusOption(0)"
        @keydown.end.prevent="focusOption(documents.length - 1)"
      >
        <button
          v-for="(doc, i) in documents"
          :key="doc.id"
          role="option"
          tabindex="-1"
          :aria-selected="doc.id === currentId"
          @click="open(doc.id)"
          @keydown.up.prevent="focusOption(i - 1)"
          @keydown.down.prevent="focusOption(i + 1)"
        >
          <Check /><span>{{ doc.title }}</span
          ><small :class="{ submitted: doc.submitted }">{{
            adjudicating
              ? doc.submitted
                ? '已定稿'
                : '待裁定'
              : doc.submitted
                ? '已提交'
                : '未提交'
          }}</small>
        </button>
      </div>
    </div>
    <ToolButton
      class="icon"
      label="上一篇"
      hint="切换到上一篇文书"
      :disabled-reason="disabledReason || (current <= 0 ? '已是第一篇文书' : '')"
      @click="open(documents[current - 1].id)"
      ><ChevronLeft
    /></ToolButton>
    <span>{{ current + 1 }} / {{ documents.length }}</span>
    <ToolButton
      class="icon"
      label="下一篇"
      hint="切换到下一篇文书"
      :disabled-reason="
        disabledReason || (current >= documents.length - 1 ? '已是最后一篇文书' : '')
      "
      @click="open(documents[current + 1].id)"
      ><ChevronRight
    /></ToolButton>
  </div>
</template>

<style scoped>
.navigation {
  flex: none;
}
.navigation > span {
  white-space: nowrap;
}
.picker {
  position: relative;
}
[aria-expanded='true'] .chevron {
  transform: rotate(180deg);
}
[role='listbox'] {
  position: absolute;
  z-index: 6;
  top: calc(100% + 5px);
  left: 0;
  width: min(400px, 100vw - 2 * var(--pad));
  max-height: min(420px, 60dvh);
  overflow: auto;
  padding: 5px;
  background: white;
  border: 1px solid var(--line);
  border-radius: 9px;
  box-shadow: 0 6px 22px #172f4426;
}
[role='option'] {
  display: grid;
  grid-template-columns: auto 1fr auto;
  width: 100%;
  text-align: left;
  padding: 10px 9px;
  gap: 8px;
  white-space: normal;
  overflow-wrap: anywhere;
}
[aria-selected='false'] .lucide {
  visibility: hidden;
}
[aria-selected='true'] {
  color: var(--teal);
  background: var(--soft);
}
small {
  font-size: 12px;
  white-space: nowrap;
  color: var(--gray);
}
.submitted {
  color: var(--teal);
}
</style>
