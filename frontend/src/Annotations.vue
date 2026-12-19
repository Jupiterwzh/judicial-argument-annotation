<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { ChevronDown, ChevronRight, CircleCheck, ClipboardList, Merge, ScanLine, Scissors, Tags, Trash2, X } from '@lucide/vue'
import type { Item, Workbench } from './core'
import Modal from './Modal.vue'

const { w, locked } = defineProps<{ w: Workbench; locked: boolean }>()
const emit = defineEmits<{ locate: [id: string | null]; redraw: [] }>()
const active = computed(() => w.items.find(item => item.id === w.selectedId))
const problems = computed(() => {
  const ids = new Set(w.items.map(item => item.id))
  const messages = new Map<string, string[]>()
  const global: string[] = []
  for (const issue of w.issues) {
    if (issue.id && ids.has(issue.id)) {
      const notes = messages.get(issue.id) ?? []
      notes.push(issue.message)
      messages.set(issue.id, notes)
    } else global.push(issue.message)
  }
  const items = w.items.filter(item => messages.has(item.id))
  return { global, messages, items, onlyLabels: items.every(item => !item.complete) }
})
const neighbors = computed(() => w.items.filter(item =>
  item.end === active.value?.start || item.start === active.value?.end))
const palette = computed(() => [null, ...active.value?.labels ?? []]
  .map(parent => w.labels.filter(label => label.parent === parent)).filter(group => group.length))
const labels = computed(() => new Map(w.labels.map(label => [label.code, label.name])))
const list = ref<HTMLElement>()
const validation = ref<HTMLElement>()
const dialog = ref<'split' | 'merge'>()
const splitAfter = ref(0)
const folded = ref(false)

function locate() {
  if (active.value) folded.value = false
  nextTick(() => list.value?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' }))
}

function nextProblem() {
  const { items } = problems.value
  const next = items.find(item => item.start > (active.value?.start ?? -1)) ?? items[0]
  if (next) emit('locate', next.id)
  else validation.value?.focus()
}

defineExpose({ locate, nextProblem })

function label(code: string) {
  if (active.value && w.setLabel(active.value.id, code)) locate()
}

function operation(item: Item) {
  dialog.value = undefined
  emit('locate', item.id)
}
</script>

<template>
  <section class="annotations panel" aria-label="标注面板">
    <header class="pane-head row">
      <ClipboardList /><h2>标注列表</h2><span class="count">{{ w.items.length }}</span>
      <div ref="validation" class="validation push" role="status" tabindex="-1">
        <span v-if="w.conflict">请核对版本</span>
        <span v-else-if="w.submitted" class="ready"><CircleCheck />已提交</span>
        <template v-else-if="w.issues.length">
          <span v-for="(message, i) in problems.global" :key="i">{{ message }}</span>
          <button v-if="problems.items.length" class="pending" title="定位下一处问题" @click="nextProblem">
            {{ problems.onlyLabels ? '待补全' : '待处理' }} {{ problems.items.length }}<ChevronRight />
          </button>
        </template>
        <span v-else class="ready"><CircleCheck />满足提交条件</span>
      </div>
    </header>

    <div ref="list" class="entries">
      <div v-if="!w.items.length" class="empty">
        <svg width="120" height="86" viewBox="0 0 120 86" fill="none" aria-hidden="true">
          <path fill="#edf6f5" d="M9 48a48 36 0 1 1 96 0c0 22-19 31-50 31S9 70 9 48Z" />
          <rect x="28" y="9" width="67" height="65" rx="5" transform="rotate(7 28 9)" fill="#c5e4df"/>
          <rect x="21" y="9" width="73" height="65" rx="5" fill="white" stroke="#9bbebd" />
          <path d="M32 21h48m-48 9h32M32 53h48M32 62h27" stroke="#c3d1d7" stroke-width="3" stroke-linecap="round"/>
          <path fill="#9adbd2" d="M32 36h49v11H32z"/>
          <path d="M32 35v14m49-14v14" stroke="#127e72" stroke-width="2" />
          <path d="m71 42 28 13-12 4-4 12z" stroke="white" stroke-width="2.5" fill="#126e68" />
        </svg>
        <strong>还没有标注</strong>
        <span>在裁判理由中划选文字，再为片段选择标签</span>
      </div>
      <article v-for="item in w.items" :key="item.id" :data-id="item.id" :data-type="item.labels[0]"
               :class="{ selected: item === active }">
        <button class="entry" @click="emit('locate', item.id)">
          <span class="row">
            <b v-if="item.number" class="badge">P{{ item.number }}</b>
            <span v-if="item.label" class="tag">{{ item.label }} {{ labels.get(item.label) }}</span>
            <span v-for="(message, i) in problems.messages.get(item.id)" :key="i" class="pending">{{ message }}</span>
          </span>
          <span class="excerpt">{{ item.text }}</span>
        </button>
        <div v-if="item === active && !locked" class="tools row">
          <button @click="emit('redraw')"><ScanLine />重划</button>
          <button :disabled="item.end - item.start < 2" @click="dialog = 'split'; splitAfter = 0"><Scissors />拆分</button>
          <button :disabled="!neighbors.length" title="仅可合并首尾相接的片段" @click="dialog = 'merge'"><Merge />合并</button>
          <button class="danger push" @click="w.remove(item.id)"><Trash2 />删除</button>
        </div>
      </article>
    </div>

    <div class="palette" v-if="!w.submitted">
      <div class="row palette-head">
        <button class="palette-title" @click="folded = !folded" :aria-expanded="!folded">
          <Tags />{{ active ? '选择标签' : '标签速览' }}<ChevronDown :style="{transform: folded ? 'rotate(180deg)' : ''}"/>
        </button>
        <template v-if="active">
          <span class="push" v-if="active.number">P{{ active.number }}</span>
          <button v-if="active.label" @click="label('')" :disabled="locked">清除标签</button>
          <button class="icon" aria-label="取消选中" @click="emit('locate', null)"><X /></button>
        </template>
      </div>
      <div v-if="!folded" class="options">
        <template v-for="(group, index) in palette" :key="index">
          <div class="level" v-if="index">{{ labels.get(group[0].parent!) }} · {{ w.labels.find(l => l.code === group[0].parent)?.terminal ? '可细分' : '请选择子类型' }}</div>
          <div class="choices">
            <button v-for="entry in group" :key="entry.code" :data-type="index ? active?.labels[0] : entry.code"
                    :disabled="!active || locked" :aria-pressed="active?.labels.includes(entry.code) ?? false"
                    @click="label(entry.code)">
              <b>{{ entry.code }}</b>{{ entry.name }}
            </button>
          </div>
        </template>
      </div>
    </div>

    <Modal v-if="dialog === 'split' && active" title="拆分片段" @close="dialog = undefined">
      <p>点击第一段的最后一个字。两段都会保留原标签。</p>
      <div class="split-text">
        <button v-for="(char, index) in Array.from(active.text)" :key="index"
                :disabled="index + 1 === active.text.length || locked" :class="{ chosen: index < splitAfter }"
                @click="splitAfter = index + 1">{{ char === '\n' ? '↵' : char }}</button>
      </div>
      <template #actions>
        <button @click="dialog = undefined">取消</button>
        <button class="primary" :disabled="!splitAfter || locked"
                @click="w.split(active.id, active.start + splitAfter) && operation(active)">确认拆分</button>
      </template>
    </Modal>
    <Modal v-if="dialog === 'merge' && active" title="合并片段" @close="dialog = undefined">
      <p>点击相邻片段合并。标签不同时，合并后需要重新选择标签。</p>
      <button v-for="neighbor in neighbors" :key="neighbor.id" class="modal-choice" :disabled="locked"
              @click="w.merge(active.id, neighbor.id) && operation(active)">
        <b>{{ neighbor.start < active.start ? '向前合并' : '向后合并' }}</b>{{ neighbor.text }}
      </button>
    </Modal>
  </section>
</template>
