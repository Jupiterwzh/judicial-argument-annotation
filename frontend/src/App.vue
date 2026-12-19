<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { BookOpen, Check, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, CloudCheck, CloudOff,
  Files, GripVertical, MousePointer2, Redo2, Save, Scissors, Send,
  Trash2, Undo2, UserRound, X } from '@lucide/vue'
import { useWorkbench } from './core'
import Annotations from './Annotations.vue'
import Reader from './Reader.vue'
import Modal from './Modal.vue'

const toast = ref('')
const toastTimer = ref<number>()

function showToast(message: string) {
  window.clearTimeout(toastTimer.value)
  toast.value = message
  toastTimer.value = window.setTimeout(() => { toast.value = '' }, 3000)
}

const w = useWorkbench(showToast)
const reader = ref<InstanceType<typeof Reader>>()
const annotations = ref<InstanceType<typeof Annotations>>()
const adjusting = ref(false)
const dragging = ref(false)
const tool = ref<'draw' | 'select'>('draw')
const active = computed(() => w.items.find(item => item.id === w.selectedId))
const splitAfter = ref(0)
const locked = computed(() => w.busy || w.submitted || w.conflict)
const navigatingDisabled = computed(() => w.busy || adjusting.value || dragging.value)
const blocked = computed(() => locked.value || navigatingDisabled.value)
const current = computed(() => w.documents.findIndex(d => d.id === w.doc?.id))
const modal = ref<'guide' | 'submit' | 'withdraw' | 'documents' | 'reload' | 'split'>()
const ratio = ref(62)
const workspace = ref<HTMLElement>()
const documentKey = 'annotation.currentDocument'
const status = computed(() => w.submitted && !w.busy && !w.error ? '已提交' : ({
  idle: '', loading: '加载中', saving: '保存中', saved: '已保存', failed: '操作失败',
  submitting: '提交中', withdrawing: '撤回中', dirty: '未保存',
})[w.status])
const titles = { guide: '标注指南', submit: '提交标注', withdraw: '撤回提交', split: '拆分片段',
  documents: '切换文书', reload: '加载最新版本' }

watch([() => w.doc?.id, () => w.submitted, () => w.conflict], () => {
  toast.value = ''
  tool.value = w.submitted || w.conflict ? 'select' : 'draw'
})

function select(id: string | null, origin: 'list' | 'source' | 'new' = 'source') {
  if (id && origin !== 'new') tool.value = 'select'
  w.select(id)
  annotations.value?.locate()
  if (origin === 'list' && id) reader.value?.locate()
}

function chooseTool(value: 'draw' | 'select') {
  tool.value = value
  if (value === 'draw') select(null)
  if (w.selectedId) reader.value?.locate()
  else reader.value?.show(false)
}

function split() {
  const item = active.value
  if (item && w.split(item.id, item.start + splitAfter.value)) {
    modal.value = undefined
    select(item.id, 'list')
  }
}

function resize(value: number) {
  ratio.value = Math.min(74, Math.max(35, Math.round(value)))
}

function drag(event: PointerEvent) {
  if (!(event.target as Element).hasPointerCapture(event.pointerId)) return
  const box = workspace.value!.getBoundingClientRect()
  resize((event.clientX - box.left) * 100 / box.width)
}

async function open(id: string) {
  modal.value = undefined
  if (!await w.open(id)) return
  select(null)
  try {
    sessionStorage.setItem(documentKey, id)
  } catch {
    // 浏览器禁用会话存储时仍允许切换文书。
  }
}

async function init() {
  if (!await w.init()) return
  let id: string | null
  try {
    id = sessionStorage.getItem(documentKey)
  } catch {
    return
  }
  if (id && id !== w.doc?.id && w.documents.some(doc => doc.id === id)) await w.open(id)
}

async function confirm() {
  const action = modal.value
  modal.value = undefined
  if (action === 'reload') await w.reload()
  if (action === 'withdraw') await w.withdraw()
  if (action === 'submit' && !await w.submit() && w.issues.length) annotations.value?.nextProblem()
}

function shortcut(e: KeyboardEvent) {
  if (modal.value) return
  if (e.key === 'Escape') {
    if (adjusting.value) reader.value?.adjust(false)
    else if (!dragging.value) select(null)
  }
  if (e.key === 'Delete' && !blocked.value && w.selectedId) w.remove(w.selectedId)
  if (!e.ctrlKey && !e.metaKey) return
  const key = e.key.toLowerCase()
  if (!['s', 'y', 'z'].includes(key)) return
  e.preventDefault()
  if (blocked.value) return
  if (key === 's') w.save()
  else if (key === 'y' || e.shiftKey) w.redo()
  else w.undo()
}

function unload(event: BeforeUnloadEvent) {
  if (w.dirty || w.busy) {
    event.preventDefault()
    event.returnValue = true
  }
}

onMounted(() => {
  window.addEventListener('keydown', shortcut)
  window.addEventListener('beforeunload', unload)
  init()
})
onUnmounted(() => {
  window.clearTimeout(toastTimer.value)
  window.removeEventListener('keydown', shortcut)
  window.removeEventListener('beforeunload', unload)
})
</script>

<template>
  <header class="mast row">
    <img src="/mark.svg" alt="" width="34" height="34">
    <strong>法律论证标注</strong><i class="divider" /><span class="stage">命题标注</span>
    <button class="push" @click="modal = 'guide'"><BookOpen />标注指南</button>
    <i class="divider" /><span class="user row"><UserRound />演示标注者</span>
  </header>
  <template v-if="w.doc">
    <div v-if="toast" :key="toastTimer" role="alert" class="toast row">
      <CircleAlert /><span>{{ toast }}</span>
    </div>
    <div class="commands row">
      <div class="row navigation">
        <button class="outline" :disabled="navigatingDisabled" @click="modal = 'documents'">
          <Files />切换文书<ChevronDown />
        </button>
        <button class="icon" title="上一篇" aria-label="上一篇" :disabled="current <= 0 || navigatingDisabled"
                @click="open(w.documents[current-1].id)"><ChevronLeft /></button>
        <span>{{ current + 1 }} / {{ w.documents.length }}</span>
        <button class="icon" title="下一篇" aria-label="下一篇" :disabled="current >= w.documents.length - 1 || navigatingDisabled"
                @click="open(w.documents[current+1].id)"><ChevronRight /></button>
      </div>
      <div class="row editing" role="group" aria-label="编辑工具">
        <i class="divider" />
        <button class="icon" title="撤销 (Ctrl+Z)" aria-label="撤销" :disabled="!w.canUndo || blocked" @click="w.undo"><Undo2 /></button>
        <button class="icon" title="重做 (Ctrl+Y)" aria-label="重做" :disabled="!w.canRedo || blocked" @click="w.redo"><Redo2 /></button>
        <i class="divider" />
        <button class="icon" title="选择" aria-label="选择" :aria-pressed="tool === 'select' && !adjusting"
                :disabled="navigatingDisabled" @click="chooseTool('select')"><MousePointer2 /></button>
        <button class="icon" title="划选新命题" aria-label="划选新命题" :aria-pressed="tool === 'draw' && !adjusting"
                :disabled="blocked" @click="chooseTool('draw')"><Highlighter /></button>
        <button class="icon" title="拆分" aria-label="拆分" :disabled="blocked || !active || active.end - active.start < 2"
                @click="splitAfter = 0; modal = 'split'"><Scissors /></button>
        <button class="icon remove" title="删除 (Delete)" aria-label="删除" :disabled="blocked || !active"
                @click="active && w.remove(active.id)"><Trash2 /></button>
      </div>
      <span class="push row status" role="status">
        <CloudOff v-if="w.status === 'failed'"/><CloudCheck v-else-if="w.status === 'saved'"/>{{ status }}
      </span>
      <template v-if="!w.submitted">
        <button class="outline" title="保存 (Ctrl+S)" :disabled="blocked" @click="w.save"><Save />保存</button>
        <button class="primary" :disabled="blocked" @click="w.issues.length ? annotations?.nextProblem() : modal = 'submit'"><Send />提交</button>
      </template>
      <button v-else-if="w.doc.canWithdraw" class="outline" :disabled="w.busy || w.conflict" @click="modal = 'withdraw'">撤回提交</button>
    </div>
    <div class="alert row" v-if="w.error || w.conflict" role="alert">
      <span>{{ w.error }}{{ w.conflict ? ' 请核对最新版本，当前修改未覆盖服务器内容。' : '' }}</span>
      <button v-if="w.conflict" class="outline push" @click="modal = 'reload'">加载最新版本</button>
      <button v-else class="icon push" aria-label="关闭提示" @click="w.error = ''"><X /></button>
    </div>
    <main class="workspace" ref="workspace" :style="{ '--left': ratio + '%' }">
      <Reader ref="reader" :w="w" :tool="tool" :locked="locked" @dragging="dragging = $event"
              @toast="showToast" @adjust="adjusting = $event" @select="select" @added="select($event, 'new')" />
      <div role="separator" tabindex="0" aria-label="调整原文与列表宽度" aria-orientation="vertical"
           :aria-valuenow="ratio" aria-valuemin="35" aria-valuemax="74" class="handle"
           @pointerdown="($event.currentTarget as Element).setPointerCapture($event.pointerId)"
           @pointermove="drag" @dblclick="ratio = 62"
           @keydown.left.prevent="resize(ratio - 2)" @keydown.right.prevent="resize(ratio + 2)">
        <GripVertical />
      </div>
      <Annotations :w="w" ref="annotations" :locked="blocked" :disable-selection="navigatingDisabled"
                   @locate="select($event, 'list')" />
    </main>
  </template>
  <div v-else class="empty">
    <strong>{{ w.error || (w.busy ? '正在加载文书…' : '暂无分配的文书') }}</strong>
    <button v-if="!w.busy" class="outline" @click="init">重新加载</button>
  </div>

  <Modal v-if="modal" :title="titles[modal]" @close="modal = undefined">
    <template v-if="modal === 'documents'">
      <p>切换前会自动保存当前草稿。</p>
      <button v-for="doc in w.documents" :key="doc.id" class="modal-choice" @click="open(doc.id)">
        <Check v-if="doc.id === w.doc?.id" />{{ doc.title }}<span class="push">{{ doc.submitted ? '已提交' : '未提交' }}</span>
      </button>
    </template>
    <template v-else-if="modal === 'split' && active">
      <p>点击第一段的最后一个字。两段都会保留原标签。</p>
      <div class="split-text">
        <button v-for="(char, index) in Array.from(active.text)" :key="index"
                :disabled="index + 1 === active.text.length || blocked" :class="{ chosen: index < splitAfter }"
                @click="splitAfter = index + 1">{{ char === '\n' ? '↵' : char }}</button>
      </div>
    </template>
    <template v-else-if="modal === 'guide'">
      <h3>划分片段</h3>
      <p>先按句号分句，再看逗号和分号。引文保持完整。性质相同、没有明显支持或反对关系的连续子句可合并。过渡语跟随后一片段。</p>
      <p>使用荧光笔连续划选新命题。点击高亮或列表条目进入选择模式，拖动片段两端调整范围，也可修改标签。按 Esc 取消选中。</p>
      <p>选中后，点击工具栏的剪刀拆分片段，按 Delete 删除。需要合为一段时，可删除原片段后重新划选。</p>
      <h3>判断性质</h3>
      <p>个别判断针对本案，一般判断适用于同类情形。事实判断描述事实或经验，规范判断表达规则、权利义务或法律评价。</p>
      <p>个别规范判断中，仅合同条款及其规范性解释细分为 SM-C。一般规范判断须按原文明示的来源选择子类型。争议焦点与非论证成分不计入命题序号。</p>
      <h3>核对与保存</h3>
      <p>对照全文调整个人范围，确保覆盖全部已有片段。可拖动分隔线调整区域宽度。使用 Ctrl+S 保存草稿，Ctrl+Z 撤销，Ctrl+Y 重做。列表上方实时显示提交条件，点击待补全数量可逐条定位。提交前请自行核对是否漏标。</p>
    </template>
    <p v-else-if="modal === 'submit'">确认提交《{{ w.doc?.title }}》的 {{ w.items.length }} 条标注？提交后内容只读，阶段结束后无法撤回。</p>
    <p v-else-if="modal === 'withdraw'">撤回后可继续编辑。修改完成后请重新提交。</p>
    <p v-else>将丢弃本页尚未保存的修改，并载入服务器上的最新内容。此操作无法撤销。</p>
    <template v-if="['submit', 'withdraw', 'reload', 'split'].includes(modal)" #actions>
      <button @click="modal = undefined">取消</button>
      <button v-if="modal === 'split'" class="primary" :disabled="!splitAfter || blocked" @click="split">确认拆分</button>
      <button v-else class="primary" @click="confirm">{{ modal === 'submit' ? '确认提交' : modal === 'withdraw' ? '确认撤回' : '确认加载' }}</button>
    </template>
  </Modal>
</template>
