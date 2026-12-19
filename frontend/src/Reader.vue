<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { Minus, Plus, ScanLine, MousePointer2, LockKeyhole } from '@lucide/vue'
import type { Item, Span, Workbench } from './core'

const { w, locked, redraw } = defineProps<{ w: Workbench; locked: boolean; redraw: boolean }>()
const emit = defineEmits<{ select: [id: string | null]; cancel: []; adjust: [value: boolean] }>()
const source = ref<HTMLElement>()
const scroll = ref<HTMLElement>()
const full = ref(false)
const preview = ref<Span>()
const size = ref(19)
const chars = computed(() => Array.from(w.doc!.text))
const range = computed(() => preview.value ?? w.range)
const sections = computed(() => {
  const parts: (Span & { text: string; active?: boolean; item?: Item })[] = []
  function add(start: number, end: number, active = true, item?: Item) {
    if (start < end) parts.push({ start, end, active, item, text: chars.value.slice(start, end).join('') })
  }
  const { start, end } = range.value
  if (full.value) add(0, start, false)
  let pos = start
  if (!preview.value) {
    for (const item of w.items) {
      add(pos, item.start)
      add(item.start, item.end, true, item)
      pos = item.end
    }
  }
  add(pos, end)
  if (full.value) add(end, chars.value.length, false)
  return parts
})

async function show(all: boolean) {
  full.value = all
  await nextTick()
  scroll.value!.scrollTop = 0
  if (all) source.value?.querySelector('.inside')?.scrollIntoView({ block: 'nearest' })
}

function adjust(enabled: boolean) {
  preview.value = enabled ? { ...w.range } : undefined
  emit('adjust', enabled)
  show(enabled)
}

function apply() {
  const { start, end } = preview.value!
  if (w.setRange(start, end)) adjust(false)
}

function locate() {
  if (preview.value) adjust(false)
  nextTick(() => source.value?.querySelector('.selected')?.scrollIntoView({ block: 'nearest' }))
}

watch(() => w.doc?.id, () => show(false))
defineExpose({ locate, adjust, startRedraw: async () => {
  if (full.value) await show(false)
  locate()
} })

// 序号用伪元素渲染，Range 的字符串仅包含原文，换行也按正文码点计数。
function selection() {
  const sel = window.getSelection()
  if (!sel?.rangeCount || sel.isCollapsed || !source.value) return
  const r = sel.getRangeAt(0)
  if (!source.value.contains(r.commonAncestorContainer)) return
  const before = document.createRange()
  before.selectNodeContents(source.value)
  before.setEnd(r.startContainer, r.startOffset)
  const start = (full.value ? 0 : w.range.start) + Array.from(before.toString()).length
  const end = start + Array.from(r.toString()).length
  if (start < end) return { start, end }
}

let dragging = false
function finish() {
  if (!dragging) return
  dragging = false
  const span = selection()
  if (!span || locked || (full.value && !preview.value)) return
  window.getSelection()?.removeAllRanges()
  const { start, end } = span
  if (preview.value) preview.value = span
  else if (redraw && w.selectedId) {
    if (w.redraw(w.selectedId, start, end)) emit('select', w.selectedId)
  } else if (w.add(start, end)) emit('select', w.items.find(item => item.start === start)!.id)
  ignoreClick = true
  setTimeout(() => { ignoreClick = false }, 0)
}

let ignoreClick = false
function click(id?: string) {
  if (ignoreClick || selection() || preview.value || redraw) return
  emit('select', id ?? null)
}

onMounted(() => document.addEventListener('pointerup', finish))
onUnmounted(() => document.removeEventListener('pointerup', finish))
</script>

<template>
  <section class="reader panel" aria-label="文书阅读">
    <header class="pane-head row">
      <button class="tab" :aria-pressed="!full" :disabled="!!preview" @click="show(false)">裁判理由</button>
      <button class="tab" :aria-pressed="full" :disabled="!!preview || redraw" @click="show(true)">文书全文</button>
      <div class="zoom row push">
        <button class="icon" title="缩小字号" :disabled="size <= 15" @click="size--"><Minus /></button>
        <button title="还原字号" @click="size = 19">{{ size }}</button>
        <button class="icon" title="放大字号" :disabled="size >= 28" @click="size++"><Plus /></button>
      </div>
      <button v-if="!locked && !preview && !redraw" class="outline" @click="adjust(true)"><ScanLine />调整范围</button>
    </header>
    <div v-if="preview" class="notice row">
      <span>在全文中划选新的裁判理由，仅对本人有效。已选 {{ range.end - range.start }} 字</span>
      <button class="push" @click="adjust(false)">取消</button>
      <button class="primary" @click="apply">应用范围</button>
    </div>
    <div v-else-if="redraw" class="notice row">
      在原文中重新划选片段，保留原标签
      <button class="push outline" @click="emit('cancel')">取消重划</button>
    </div>
    <div ref="scroll" class="paper-scroll">
      <div class="paper">
        <h1>{{ w.doc!.title }}</h1>
        <div class="section-title">{{ full ? '文书全文' : '裁判理由' }}</div>
        <div id="source" ref="source" :style="{ fontSize: size + 'px' }" :class="{ full, adjusting: preview }"
             @pointerdown="dragging = true"><span v-for="part in sections" :key="part.start"
          :data-start="part.start" :data-id="part.item?.id" :data-type="part.item?.labels[0]"
          :data-number="part.item?.number ? 'P' + part.item.number : part.item?.label"
          :class="{ inside: part.active, selected: part.item?.id === w.selectedId }"
          @click="click(part.item?.id)">{{ part.text }}</span></div>
      </div>
    </div>
    <footer class="pane-foot row">
      <LockKeyhole v-if="locked" /><MousePointer2 v-else />
      <span>{{ locked ? '只读模式' : preview ? '高亮部分为新的标注范围' : full ? '高亮部分为裁判理由，返回裁判理由可继续标注' :
        redraw ? '重新划选以替换当前范围' : '划选文字即可添加标注，可连续划选' }}</span>
      <span class="push">{{ full ? chars.length : range.end - range.start }} 字</span>
    </footer>
  </section>
</template>
