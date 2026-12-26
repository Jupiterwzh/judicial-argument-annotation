<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  BookOpen,
  CircleAlert,
  CloudCheck,
  CloudOff,
  GripVertical,
  MousePointer2,
  Redo2,
  RotateCcw,
  Save,
  Scissors,
  Send,
  Trash2,
  Undo2,
  UserRound,
  X,
} from '@lucide/vue'
import { useWorkbench } from './core'
import DocumentNavigation from './DocumentNavigation.vue'
import { rememberedDocument, rememberDocument } from './documentSession'
import Annotations from './Annotations.vue'
import Reader from './Reader.vue'
import Modal from './Modal.vue'
import WorkbenchHelp from './WorkbenchHelp.vue'
import ToolButton from './ToolButton.vue'
import StageNav from './StageNav.vue'
import ReviewPanel from './ReviewPanel.vue'

const { adjudicating } = defineProps<{ adjudicating?: boolean }>()
const toast = ref('')
const toastTimer = ref<number>()

function showToast(message: string) {
  window.clearTimeout(toastTimer.value)
  toast.value = message
  toastTimer.value = window.setTimeout(() => {
    toast.value = ''
  }, 3000)
}

const w = useWorkbench(showToast, adjudicating)
const panel = ref<InstanceType<typeof ReviewPanel>>()
const reader = ref<InstanceType<typeof Reader>>()
const annotations = ref<InstanceType<typeof Annotations>>()
const adjusting = ref(false)
const dragging = ref(false)
const tool = ref<'select' | 'split'>('select')
const locked = computed(() => (w.busy && !w.autosaving) || w.submitted || w.conflict || w.uncertain)
const interactionBlock = computed(() => {
  if (w.uncertain) return '请先核实上次操作结果'
  if (w.busy && !w.autosaving) return '请等待当前操作完成'
  if (adjusting.value) return '请先应用或取消范围调整'
  if (dragging.value) return '请先结束片段边界拖动'
  return ''
})
const navigationBlock = computed(() =>
  w.autosaving ? '正在自动保存，请稍候' : interactionBlock.value,
)
const editBlock = computed(() => {
  if (w.conflict) return '请先核对并加载最新版本'
  if (w.submitted) return adjudicating ? '已定稿的结果只可查看' : '已提交的标注只可查看'
  return interactionBlock.value
})
const writeBlock = computed(() => editBlock.value || navigationBlock.value)
const itemBlock = computed(
  () => editBlock.value || (w.review?.rangeConfirmed === false ? '请先确认裁判理由范围' : ''),
)
const blocked = computed(() => !!itemBlock.value)
const choosing = ref(false)
const modal = ref<'help' | 'submit' | 'withdraw' | 'reload' | 'reset'>()
const defaultWidth = adjudicating ? 54 : 62
const ratio = ref(defaultWidth)
const workspace = ref<HTMLElement>()
const documentKey = adjudicating ? 'adjudication.currentDocument' : 'annotation.currentDocument'
const status = computed(() =>
  w.submitted && !w.busy && !w.error
    ? adjudicating
      ? '已定稿'
      : '已提交'
    : {
        idle: '',
        loading: '加载中',
        saving: '保存中',
        saved: '已保存',
        failed: w.uncertain ? '待核实' : '操作失败',
        autosaving: '自动保存中',
        autosaved: '已自动保存',
        autosaveFailed: w.uncertain ? '待核实' : '自动保存失败',
        submitting: adjudicating ? '定稿中' : '提交中',
        withdrawing: '撤回中',
        dirty: '未保存',
      }[w.status],
)
const titles = {
  help: adjudicating ? '命题裁定工作台使用帮助' : '命题标注工作台使用帮助',
  submit: adjudicating ? '命题定稿' : '提交标注',
  reset: '重新比对',
  withdraw: '撤回提交',
  reload: '加载最新版本',
}

// 从首次未保存的改动开始计时，连续编辑不会重新计时。
watch(
  () =>
    w.dirty &&
    !w.busy &&
    !w.submitted &&
    !w.conflict &&
    !w.uncertain &&
    !choosing.value &&
    (!modal.value || modal.value === 'help'),
  (pending, _, onCleanup) => {
    if (!pending) return
    const timer = window.setTimeout(() => w.autosave(), 30_000)
    onCleanup(() => window.clearTimeout(timer))
  },
)

watch([() => w.doc?.id, () => w.submitted, () => w.conflict, () => w.uncertain], () => {
  if (!w.doc) {
    modal.value = undefined
    adjusting.value = false
    dragging.value = false
  }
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
  if (adjudicating) {
    reader.value?.compare()
    if (id) panel.value?.results()
  }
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
  resize(((event.clientX - box.left) * 100) / box.width)
}

async function open(id: string) {
  if (!(await w.open(id))) return
  select(null)
  rememberDocument(documentKey, id)
}

async function init() {
  if (!(await w.init())) return
  const id = rememberedDocument(documentKey)
  if (id && id !== w.doc?.id && w.documents.some((doc) => doc.id === id)) await w.open(id)
}

function reportSubmissionIssue() {
  if (!w.issues.length) return false
  const item = annotations.value?.nextProblem()
  const issue = w.issues.find((entry) => entry.id === item?.id) ?? w.issues[0]
  if (item && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    // 两个面板都在下一次 DOM 更新后滚动到选中项。
    nextTick(() => {
      if (w.selectedId !== item.id) return
      workspace.value?.querySelectorAll('[data-id].selected').forEach((element) => {
        pulses.push(
          element.animate([{ offset: 0.5, backgroundColor: '#ffda81' }], {
            duration: 560,
            iterations: 2,
            easing: 'ease-in-out',
          }),
        )
      })
    })
  }
  if (issue.id && item?.number && !item.complete)
    showToast(adjudicating ? '请补全标签再定稿' : '请补全标签再提交')
  else if (!w.items.some((entry) => entry.number)) showToast('请先在裁判理由中标注至少一条命题')
  else showToast(issue.message)
  return true
}

function requestSubmit() {
  if (w.review) {
    if (!w.review.rangeConfirmed) return showToast('请先确认裁判理由范围')
    if (w.pending.length) {
      panel.value?.pending()
      return showToast('请先确认剩余的 ' + w.pending.length + ' 组分歧')
    }
    panel.value?.results()
  }
  if (reportSubmissionIssue()) return
  toast.value = ''
  modal.value = 'submit'
}

async function confirm() {
  const action = modal.value
  modal.value = undefined
  if (action === 'reload' && (await w.reload()) && adjusting.value) reader.value?.adjust(false)
  if (action === 'withdraw') await w.withdraw()
  if (action === 'reset' && (await w.reset())) {
    reader.value?.compare()
    panel.value?.pending()
  }
  if (action === 'submit' && !(await w.submit()) && !w.error) reportSubmissionIssue()
}

function shortcut(e: KeyboardEvent) {
  if (modal.value || choosing.value) return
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
  if (editBlock.value) return
  if (key === 's' && writeBlock.value) return
  if (key === 's') w.save()
  else if (key === 'y' || e.shiftKey) w.redo()
  else w.undo()
}

function unload(event: BeforeUnloadEvent) {
  if (w.dirty || w.busy || w.uncertain) {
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
    <img src="/mark.svg" alt="" width="34" height="34" />
    <strong>法律论证标注</strong><i class="divider" /><StageNav :adjudicating="adjudicating" />
    <button class="push" @click="modal = 'help'"><BookOpen />帮助</button>
    <i class="divider" /><span class="user row"
      ><UserRound />{{ adjudicating ? '演示裁定者' : '演示标注者' }}</span
    >
  </header>
  <template v-if="w.doc">
    <div v-if="toast" :key="toastTimer" role="alert" class="toast row">
      <CircleAlert /><span>{{ toast }}</span>
    </div>
    <div class="commands row" :class="{ adjudicating }">
      <DocumentNavigation
        v-model="choosing"
        :documents="w.documents"
        :adjudicating="adjudicating"
        :current-id="w.doc.id"
        :disabled-reason="navigationBlock"
        @open="open"
      />
      <div class="row editing" role="group" aria-label="编辑工具">
        <i class="divider" />
        <ToolButton
          class="icon"
          label="撤销"
          shortcut="Ctrl+Z"
          hint="撤销上一次编辑"
          :disabled-reason="editBlock || (!w.canUndo ? '暂无可撤销的编辑' : '')"
          @click="w.undo"
          ><Undo2
        /></ToolButton>
        <ToolButton
          class="icon"
          label="重做"
          shortcut="Ctrl+Y"
          hint="恢复刚撤销的编辑"
          :disabled-reason="editBlock || (!w.canRedo ? '暂无可恢复的编辑' : '')"
          @click="w.redo"
          ><Redo2
        /></ToolButton>
        <i class="divider" />
        <ToolButton
          class="icon"
          label="选择"
          :aria-pressed="tool === 'select' && !adjusting"
          :hint="
            locked
              ? '点击高亮片段查看对应标注'
              : '拖动划选新增标注。点击高亮片段选中，拖动两端调整范围。'
          "
          :disabled-reason="
            interactionBlock || (w.review?.rangeConfirmed === false ? itemBlock : '')
          "
          @click="chooseTool('select')"
          ><MousePointer2
        /></ToolButton>
        <ToolButton
          class="icon"
          label="拆分"
          :aria-pressed="tool === 'split'"
          hint="点击高亮片段中的分隔线拆分，可连续操作。按 Esc 退出。"
          :disabled-reason="itemBlock"
          @click="chooseTool('split')"
          ><Scissors
        /></ToolButton>
        <i class="divider" />
        <ToolButton
          class="icon remove"
          label="删除"
          shortcut="Delete"
          hint="删除当前选中的标注"
          :disabled-reason="itemBlock || (!w.selectedId ? '请先选中一条标注' : '')"
          @click="w.selectedId && w.remove(w.selectedId)"
          ><Trash2
        /></ToolButton>
      </div>
      <span class="push row status" role="status">
        <CloudOff v-if="w.status === 'failed' || w.status === 'autosaveFailed'" />
        <CloudCheck v-else-if="w.status === 'saved' || w.status === 'autosaved'" />{{ status }}
      </span>
      <template v-if="!w.submitted">
        <ToolButton
          v-if="adjudicating"
          class="icon"
          label="重新比对"
          hint="放弃本篇裁定进度，按原始提交重新比对"
          :disabled-reason="writeBlock"
          @click="modal = 'reset'"
          ><RotateCcw
        /></ToolButton>
        <ToolButton
          class="outline"
          label="保存"
          hint="立即保存当前草稿。有改动时每 30 秒自动保存。"
          shortcut="Ctrl+S"
          :disabled-reason="writeBlock"
          @click="w.save"
          ><Save />保存</ToolButton
        >
        <button class="primary" :disabled="!!writeBlock" @click="requestSubmit"
          ><Send />{{ adjudicating ? '定稿' : '提交' }}</button
        >
      </template>
      <button
        v-else-if="w.doc.canWithdraw"
        class="outline"
        :disabled="w.busy || w.conflict"
        @click="modal = 'withdraw'"
        >撤回提交</button
      >
    </div>
    <div class="alert row" v-if="w.error || w.conflict" role="alert">
      <span
        >{{ w.error }}{{ w.conflict ? ' 请核对最新版本，当前修改未覆盖服务器内容。' : '' }}</span
      >
      <button v-if="w.uncertain" class="outline push" :disabled="w.busy" @click="w.retry"
        >重试并核实</button
      >
      <button v-else-if="w.conflict" class="outline push" @click="modal = 'reload'"
        >加载最新版本</button
      >
      <button v-else class="icon push" aria-label="关闭提示" @click="w.error = ''"><X /></button>
    </div>
    <main class="workspace" ref="workspace" :style="{ '--left': ratio + '%' }">
      <Reader
        ref="reader"
        :w="w"
        :tool="tool"
        :locked="locked"
        @dragging="dragging = $event"
        @toast="showToast"
        @adjust="adjust"
        @select="select"
        @added="select"
        @locate="locate"
        @group="panel?.locateGroup($event)"
      />
      <div
        role="separator"
        tabindex="0"
        aria-label="调整原文与列表宽度"
        aria-orientation="vertical"
        :aria-valuenow="ratio"
        aria-valuemin="35"
        aria-valuemax="74"
        class="handle"
        @pointerdown="($event.currentTarget as Element).setPointerCapture($event.pointerId)"
        @pointermove="drag"
        @dblclick="ratio = defaultWidth"
        @keydown.left.prevent="resize(ratio - 2)"
        @keydown.right.prevent="resize(ratio + 2)"
      >
        <GripVertical />
      </div>
      <ReviewPanel
        v-if="w.review"
        ref="panel"
        :key="w.doc.id"
        :w="w"
        :locked="blocked"
        :disabled="!!interactionBlock"
        @compare="reader?.compare($event)"
        @preview="(plan, pin) => reader?.previewPlan(plan, pin)"
        @locate="locate"
      >
        <Annotations
          :w="w"
          ref="annotations"
          :locked="blocked"
          :disable-selection="!!interactionBlock"
          @locate="locate"
        />
      </ReviewPanel>
      <Annotations
        v-else
        :w="w"
        ref="annotations"
        :locked="blocked"
        :disable-selection="!!interactionBlock"
        @locate="locate"
      />
    </main>
  </template>
  <div v-else class="empty">
    <strong>{{ w.error || (w.busy ? '正在加载文书…' : '暂无分配的文书') }}</strong>
    <button v-if="!w.busy" class="outline" @click="init">重新加载</button>
  </div>

  <Modal v-if="modal" :title="titles[modal]" @close="modal = undefined">
    <WorkbenchHelp v-if="modal === 'help'" :adjudicating="adjudicating" />
    <p v-else-if="modal === 'reset'"
      >将清空《{{ w.doc?.title }}》已保存和未保存的裁定进度，按原始提交重新比对。此操作无法撤销。</p
    >
    <p v-else-if="modal === 'submit' && adjudicating"
      >确认将《{{ w.doc?.title }}》的
      {{ w.items.length }} 条标注定为命题终版？定稿后结果只读，无法撤回。</p
    >
    <p v-else-if="modal === 'submit'"
      >确认提交《{{ w.doc?.title }}》的
      {{ w.items.length }} 条标注？提交后内容只读，阶段结束后无法撤回。</p
    >
    <p v-else-if="modal === 'withdraw'">撤回后可继续编辑。修改完成后请重新提交。</p>
    <p v-else>将丢弃本页尚未保存的修改，并载入服务器上的最新内容。此操作无法撤销。</p>
    <template v-if="modal !== 'help'" #actions>
      <button @click="modal = undefined">取消</button>
      <button class="primary" @click="confirm">{{
        modal === 'submit'
          ? adjudicating
            ? '确认定稿'
            : '确认提交'
          : modal === 'reset'
            ? '确认重新比对'
            : modal === 'withdraw'
              ? '确认撤回'
              : '确认加载'
      }}</button>
    </template>
  </Modal>
</template>

<style scoped>
@media (max-width: 600px) {
  .adjudicating .icon[aria-label='重新比对'] {
    order: 2;
  }
  .adjudicating .editing {
    width: auto;
    flex: 1 0 80%;
  }
}
</style>
