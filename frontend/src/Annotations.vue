<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { labelGroups, labelPath } from './core/annotations'
import { ChevronDown, ChevronRight, CircleCheck, ClipboardList, Tags, Trash2, X } from '@lucide/vue'
import type { Workbench } from './core'
import ToolButton from './ToolButton.vue'
import { useLabelStyles } from './labelStyle'

const { w, locked, disableSelection } = defineProps<{
  w: Workbench
  locked: boolean
  disableSelection: boolean
}>()
const emit = defineEmits<{ locate: [id: string | null] }>()
const readOnly = computed(() => w.submitted || w.resolving)
const active = computed(() => w.items.find((item) => item.id === w.selectedId))
const problems = computed(() => {
  const ids = new Set(w.items.map((item) => item.id))
  const messages = new Map<string, string[]>()
  const global: string[] = []
  for (const issue of w.issues) {
    if (issue.id && ids.has(issue.id)) {
      const notes = messages.get(issue.id) ?? []
      notes.push(issue.message)
      messages.set(issue.id, notes)
    } else global.push(issue.message)
  }
  const items = w.items.filter((item) => messages.has(item.id))
  return { global, messages, items, onlyLabels: items.every((item) => !item.complete) }
})
const labelStyles = useLabelStyles(w)
const preview = ref<string[]>([])
watch([() => w.doc?.id, active], () => {
  preview.value = []
})
const path = computed(() => active.value?.labels ?? preview.value)
const palette = computed(() => labelGroups(w.labels, path.value))
const labels = computed(() => new Map(w.labels.map((label) => [label.code, label.name])))
const list = ref<HTMLElement>()
const validation = ref<HTMLElement>()
const folded = ref(false)

function locate() {
  if (active.value) folded.value = false
  nextTick(() => list.value?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' }))
}

function nextProblem() {
  const { items } = problems.value
  const next = items.find((item) => item.start > (active.value?.start ?? -1)) ?? items[0]
  if (next) emit('locate', next.id)
  else validation.value?.focus()
  return next
}

defineExpose({ locate, nextProblem })

function label(code: string) {
  if (!active.value) preview.value = labelPath(w.labels, code) ?? []
  else if (w.setLabel(active.value.id, code)) locate()
}
</script>

<template>
  <section class="annotations panel" aria-label="标注面板">
    <header class="pane-head row">
      <ClipboardList /><h2>标注列表</h2><span class="count">{{ w.items.length }}</span>
      <div ref="validation" class="validation push" role="status" tabindex="-1">
        <span v-if="w.conflict">请核对版本</span>
        <span v-else-if="w.submitted" class="ready"
          ><CircleCheck />{{ w.review ? '已定稿' : '已提交' }}</span
        >
        <span v-else-if="w.resolving">只读 · 还有 {{ w.pending.length }} 组分歧</span>
        <template v-else-if="w.issues.length">
          <span v-for="(message, i) in problems.global" :key="i">{{ message }}</span>
          <button
            v-if="problems.items.length"
            class="pending"
            title="定位下一处问题"
            :disabled="disableSelection"
            @click="nextProblem"
          >
            {{ problems.onlyLabels ? '待补全' : '待处理' }} {{ problems.items.length
            }}<ChevronRight />
          </button>
        </template>
        <span v-else class="ready"
          ><CircleCheck />{{ w.review ? '满足定稿条件' : '满足提交条件' }}</span
        >
      </div>
    </header>

    <div
      ref="list"
      class="entries"
      @click.self="!disableSelection && $event.offsetX < list!.clientWidth && emit('locate', null)"
    >
      <div v-if="!w.items.length" class="empty">
        <svg width="120" height="86" viewBox="0 0 120 86" fill="none" aria-hidden="true">
          <path fill="#edf6f5" d="M9 48a48 36 0 1 1 96 0c0 22-19 31-50 31S9 70 9 48Z" />
          <rect
            x="28"
            y="9"
            width="67"
            height="65"
            rx="5"
            transform="rotate(7 28 9)"
            fill="#c5e4df"
          />
          <rect x="21" y="9" width="73" height="65" rx="5" fill="white" stroke="#9bbebd" />
          <path
            d="M32 21h48m-48 9h32M32 53h48M32 62h27"
            stroke="#c3d1d7"
            stroke-width="3"
            stroke-linecap="round"
          />
          <path fill="#9adbd2" d="M32 36h49v11H32z" />
          <path d="M32 35v14m49-14v14" stroke="#127e72" stroke-width="2" />
          <path d="m71 42 28 13-12 4-4 12z" stroke="white" stroke-width="2.5" fill="#126e68" />
        </svg>
        <strong>还没有标注</strong>
        <span v-if="w.resolving">确认全部分歧后可补充标注</span>
        <span v-else-if="!w.submitted">在裁判理由中划选文字，再为片段选择标签</span>
      </div>
      <article
        v-for="item in w.items"
        :key="item.id"
        :data-id="item.id"
        :style="labelStyles.get(item.label)"
        :class="{ selected: item === active }"
      >
        <button
          class="entry"
          :aria-pressed="item === active"
          :disabled="disableSelection"
          @click="emit('locate', item.id)"
        >
          <span class="row">
            <b v-if="item.number" class="badge">P{{ item.number }}</b>
            <span v-if="item.label" class="tag">{{ item.label }} {{ labels.get(item.label) }}</span>
            <span v-if="w.review" class="count">{{ w.origin.get(item.id) }}</span>
            <span v-for="(message, i) in problems.messages.get(item.id)" :key="i" class="pending">{{
              message
            }}</span>
          </span>
          <span class="excerpt">{{ item.text }}</span>
        </button>
        <ToolButton
          v-if="!readOnly"
          class="icon remove"
          :disabled-reason="locked ? '当前不可编辑' : ''"
          :label="'删除 ' + (item.number ? 'P' + item.number : item.label)"
          hint="删除这条标注，保留原文"
          @click="w.remove(item.id)"
          ><Trash2
        /></ToolButton>
      </article>
    </div>

    <div class="palette" v-if="!readOnly">
      <div class="row palette-head">
        <button class="palette-title" @click="folded = !folded" :aria-expanded="!folded">
          <Tags />{{ active ? '选择标签' : '标签速览'
          }}<ChevronDown :style="{ transform: folded ? 'rotate(180deg)' : '' }" />
        </button>
        <template v-if="active">
          <span class="push" v-if="active.number">P{{ active.number }}</span>
          <button v-if="active.label" @click="label('')" :disabled="locked">清除标签</button>
          <ToolButton
            class="icon"
            label="取消选中"
            hint="取消当前选择，保留标注"
            :disabled-reason="disableSelection ? '请先结束当前操作' : ''"
            @click="emit('locate', null)"
            ><X
          /></ToolButton>
        </template>
        <button v-else-if="preview.length" class="push" @click="label('')">清除标签</button>
      </div>
      <div v-if="!folded" class="options">
        <template v-for="(group, index) in palette" :key="index">
          <div class="level" v-if="index">
            {{ labels.get(group[0].parent!) }}的子类型
            <span v-if="active && !active.labels[index]">{{
              w.labels.find((l) => l.code === group[0].parent)?.terminal ? '（可选）' : '（必选）'
            }}</span>
          </div>
          <div class="choices">
            <ToolButton
              v-for="entry in group"
              :key="entry.code"
              :style="labelStyles.get(entry.code)"
              :label="entry.code + ' ' + entry.name"
              :hint="entry.description"
              :explain-on-click="!active"
              :disabled="locked && !!active"
              :aria-pressed="path.includes(entry.code)"
              @click="label(entry.code)"
            >
              <b>{{ entry.code }}</b>{{ entry.name }}
            </ToolButton>
          </div>
        </template>
      </div>
    </div>
  </section>
</template>
