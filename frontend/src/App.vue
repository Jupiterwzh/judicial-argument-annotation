<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { BookOpen, Check, ChevronDown, ChevronLeft, ChevronRight, CircleAlert, CloudCheck, CloudOff,
  Files, GripVertical, MousePointer2, Redo2, Save, Scissors, Send,
  Trash2, Undo2, UserRound, X } from '@lucide/vue'
import { useWorkbench } from './core'
import Annotations from './Annotations.vue'
import Reader from './Reader.vue'
import Modal from './Modal.vue'
import ToolButton from './ToolButton.vue'
import StageNav from './StageNav.vue'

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
const tool = ref<'select' | 'split'>('select')
const locked = computed(() => (w.busy && !w.autosaving) || w.submitted || w.conflict)
const interactionBlock = computed(() => {
  if (w.busy && !w.autosaving) return '请等待当前操作完成'
  if (adjusting.value) return '请先应用或取消范围调整'
  if (dragging.value) return '请先结束片段边界拖动'
  return ''
})
const navigationBlock = computed(() => w.autosaving ? '正在自动保存，请稍候' : interactionBlock.value)
const editBlock = computed(() => {
  if (w.conflict) return '请先核对并加载最新版本'
  if (w.submitted) return '已提交的标注只可查看'
  return interactionBlock.value
})
const writeBlock = computed(() => editBlock.value || navigationBlock.value)
const blocked = computed(() => !!editBlock.value)
const current = computed(() => w.documents.findIndex(d => d.id === w.doc?.id))
const modal = ref<'help' | 'submit' | 'withdraw' | 'documents' | 'reload'>()
const ratio = ref(62)
const workspace = ref<HTMLElement>()
const documentKey = 'annotation.currentDocument'
const status = computed(() => w.submitted && !w.busy && !w.error ? '已提交' : ({
  idle: '', loading: '加载中', saving: '保存中', saved: '已保存', failed: '操作失败',
  autosaving: '自动保存中', autosaved: '已自动保存', autosaveFailed: '自动保存失败',
  submitting: '提交中', withdrawing: '撤回中', dirty: '未保存',
})[w.status])
const titles = { help: '命题标注工作台使用帮助', submit: '提交标注', withdraw: '撤回提交',
  documents: '切换文书', reload: '加载最新版本' }

// 从首次未保存的改动开始计时，连续编辑不会重新计时。
watch(() => w.dirty && !w.busy && !w.submitted && !w.conflict && (!modal.value || modal.value === 'help'),
  (pending, _, onCleanup) => {
    if (!pending) return
    const timer = window.setTimeout(() => w.autosave(), 30_000)
    onCleanup(() => window.clearTimeout(timer))
  })

watch([() => w.doc?.id, () => w.submitted, () => w.conflict], () => {
  toast.value = ''
  tool.value = 'select'
})

let pulses: Animation[] = []
function stopPulses() {
  for (const pulse of pulses) pulse.cancel()
  pulses = []
}

watch(() => w.items, stopPulses)

function select(id: string | null) {
  stopPulses()
  w.select(id)
  annotations.value?.locate()
}

function locate(id: string | null) {
  tool.value = 'select'
  select(id)
  if (id) reader.value?.locate()
}

function chooseTool(value: 'select' | 'split') {
  tool.value = value
}

function adjust(enabled: boolean) {
  adjusting.value = enabled
  if (enabled) tool.value = 'select'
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

function reportSubmissionIssue() {
  if (!w.issues.length) return false
  const item = annotations.value?.nextProblem()
  const issue = w.issues.find(entry => entry.id === item?.id) ?? w.issues[0]
  if (item && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    // 两个面板都在下一次 DOM 更新后滚动到选中项。
    nextTick(() => {
      if (w.selectedId !== item.id) return
      workspace.value?.querySelectorAll('[data-id].selected').forEach(element => {
        pulses.push(element.animate([{ offset: 0.5, backgroundColor: '#ffda81' }],
          { duration: 560, iterations: 2, easing: 'ease-in-out' }))
      })
    })
  }
  if (issue.id && item?.number && !item.complete) showToast('请补全标签再提交')
  else if (!w.items.some(entry => entry.number)) showToast('请先在裁判理由中标注至少一条命题')
  else showToast(issue.message)
  return true
}

function requestSubmit() {
  if (reportSubmissionIssue()) return
  toast.value = ''
  modal.value = 'submit'
}

async function confirm() {
  const action = modal.value
  modal.value = undefined
  if (action === 'reload' && await w.reload() && adjusting.value) reader.value?.adjust(false)
  if (action === 'withdraw') await w.withdraw()
  if (action === 'submit' && !await w.submit() && !w.error) reportSubmissionIssue()
}

function shortcut(e: KeyboardEvent) {
  if (modal.value) return
  if (e.key === 'Escape') {
    if (adjusting.value) reader.value?.adjust(false)
    else if (tool.value === 'split') tool.value = 'select'
    else if (!dragging.value) select(null)
  }
  if (e.key === 'Delete' && !blocked.value && w.selectedId) w.remove(w.selectedId)
  if (!e.ctrlKey && !e.metaKey) return
  const key = e.key.toLowerCase()
  if (!['s', 'y', 'z'].includes(key)) return
  e.preventDefault()
  if (blocked.value) return
  if (key === 's' && writeBlock.value) return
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
    <strong>法律论证标注</strong><i class="divider" /><StageNav />
    <button class="push" @click="modal = 'help'"><BookOpen />帮助</button>
    <i class="divider" /><span class="user row"><UserRound />演示标注者</span>
  </header>
  <template v-if="w.doc">
    <div v-if="toast" :key="toastTimer" role="alert" class="toast row">
      <CircleAlert /><span>{{ toast }}</span>
    </div>
    <div class="commands row">
      <div class="row navigation">
        <button class="outline" :disabled="!!navigationBlock" @click="modal = 'documents'">
          <Files />切换文书<ChevronDown />
        </button>
        <ToolButton class="icon" label="上一篇" hint="切换到上一篇文书"
                    :disabled-reason="navigationBlock || (current <= 0 ? '已是第一篇文书' : '')"
                    @click="open(w.documents[current-1].id)"><ChevronLeft /></ToolButton>
        <span>{{ current + 1 }} / {{ w.documents.length }}</span>
        <ToolButton class="icon" label="下一篇" hint="切换到下一篇文书"
                    :disabled-reason="navigationBlock || (current >= w.documents.length - 1 ? '已是最后一篇文书' : '')"
                    @click="open(w.documents[current+1].id)"><ChevronRight /></ToolButton>
      </div>
      <div class="row editing" role="group" aria-label="编辑工具">
        <i class="divider" />
        <ToolButton class="icon" label="撤销" shortcut="Ctrl+Z" hint="撤销上一次编辑"
                    :disabled-reason="editBlock || (!w.canUndo ? '暂无可撤销的编辑' : '')" @click="w.undo"><Undo2 /></ToolButton>
        <ToolButton class="icon" label="重做" shortcut="Ctrl+Y" hint="恢复刚撤销的编辑"
                    :disabled-reason="editBlock || (!w.canRedo ? '暂无可恢复的编辑' : '')" @click="w.redo"><Redo2 /></ToolButton>
        <i class="divider" />
        <ToolButton class="icon" label="选择" :aria-pressed="tool === 'select' && !adjusting"
                    :hint="locked ? '点击高亮片段查看对应标注' : '拖动划选新增标注。点击高亮片段选中，拖动两端调整范围。'"
                    :disabled-reason="interactionBlock" @click="chooseTool('select')"><MousePointer2 /></ToolButton>
        <ToolButton class="icon" label="拆分" :aria-pressed="tool === 'split'"
                    hint="点击高亮片段中的分隔线拆分，可连续操作。按 Esc 退出。"
                    :disabled-reason="editBlock" @click="chooseTool('split')"><Scissors /></ToolButton>
        <i class="divider" />
        <ToolButton class="icon remove" label="删除" shortcut="Delete" hint="删除当前选中的标注"
                    :disabled-reason="editBlock || (!w.selectedId ? '请先选中一条标注' : '')"
                    @click="w.selectedId && w.remove(w.selectedId)"><Trash2 /></ToolButton>
      </div>
      <span class="push row status" role="status">
        <CloudOff v-if="w.status === 'failed' || w.status === 'autosaveFailed'"/>
        <CloudCheck v-else-if="w.status === 'saved' || w.status === 'autosaved'"/>{{ status }}
      </span>
      <template v-if="!w.submitted">
        <ToolButton class="outline" label="保存" hint="立即保存当前草稿。有改动时每 30 秒自动保存。" shortcut="Ctrl+S" :disabled-reason="writeBlock" @click="w.save"><Save />保存</ToolButton>
        <button class="primary" :disabled="!!writeBlock" @click="requestSubmit"><Send />提交</button>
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
              @toast="showToast" @adjust="adjust" @select="select" @added="select" />
      <div role="separator" tabindex="0" aria-label="调整原文与列表宽度" aria-orientation="vertical"
           :aria-valuenow="ratio" aria-valuemin="35" aria-valuemax="74" class="handle"
           @pointerdown="($event.currentTarget as Element).setPointerCapture($event.pointerId)"
           @pointermove="drag" @dblclick="ratio = 62"
           @keydown.left.prevent="resize(ratio - 2)" @keydown.right.prevent="resize(ratio + 2)">
        <GripVertical />
      </div>
      <Annotations :w="w" ref="annotations" :locked="blocked" :disable-selection="!!interactionBlock"
                   @locate="locate" />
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
    <template v-else-if="modal === 'help'">
      <h3>划选和定位</h3>
      <p>在裁判理由中拖动鼠标，松开后新增一条标注。勾选“显示全文”可查看上下文，灰色文字不在可标注范围内。划选越界或与已有片段重叠时，选区会变红。</p>
      <p>点击高亮片段或列表条目可在两侧定位。点击空白处或按 Esc 取消选中。</p>
      <h3>查看和选择标签</h3>
      <p>悬停在标签上或用 Tab 聚焦可查看说明。未选中片段时，点击标签也能查看说明，按 Esc 关闭。</p>
      <p>选中片段后，点击标签即可标注。若出现必选子类型，请继续选择。改选上一级会清除原有的下级选择。</p>
      <h3>修改片段和范围</h3>
      <p>拖动选中片段的左边缘或右边缘修改起止位置。点击剪刀后，在片段内的字符之间点击，可连续拆分并保留标签。按 Esc 退出拆分模式。</p>
      <p>按 Delete 删除选中的片段。用 Ctrl+Z 撤销，Ctrl+Y 重做。</p>
      <p>点击“调整裁判理由范围”，拖动起点或终点。范围必须覆盖所有标注。“还原”恢复进入调整时的范围，“应用范围”确认改动。</p>
      <h3>保存和提交</h3>
      <p>有改动时每 30 秒自动保存草稿，也可按 Ctrl+S 立即保存。点击列表上方的待补全数量逐条核对。确认没有漏标后提交，提交后只读，允许撤回时可撤回再修改。</p>
    </template>
    <p v-else-if="modal === 'submit'">确认提交《{{ w.doc?.title }}》的 {{ w.items.length }} 条标注？提交后内容只读，阶段结束后无法撤回。</p>
    <p v-else-if="modal === 'withdraw'">撤回后可继续编辑。修改完成后请重新提交。</p>
    <p v-else>将丢弃本页尚未保存的修改，并载入服务器上的最新内容。此操作无法撤销。</p>
    <template v-if="['submit', 'withdraw', 'reload'].includes(modal)" #actions>
      <button @click="modal = undefined">取消</button>
      <button class="primary" @click="confirm">{{ modal === 'submit' ? '确认提交' : modal === 'withdraw' ? '确认撤回' : '确认加载' }}</button>
    </template>
  </Modal>
</template>
