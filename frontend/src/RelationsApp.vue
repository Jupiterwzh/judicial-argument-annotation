<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { BookOpen, Check, ChevronDown, CloudCheck, CloudOff, Files, GripVertical, Hand,
  MousePointer2, Plus, Redo2, Zap, Save, Send, Undo2, UserRound, X } from '@lucide/vue'
import { useRelations } from './core/useRelations'
import type { EndpointOptions } from './core/arguments'
import type { Ref } from './core/relations'
import type { Point } from './graph/layout'
import RelationBasis from './RelationBasis.vue'
import RelationLedger from './RelationLedger.vue'
import RelationTools from './RelationTools.vue'
import Modal from './Modal.vue'
import RelationEditor from './RelationEditor.vue'
import RelationGraph from './graph/RelationGraph.vue'
import StageNav from './StageNav.vue'
import ToolButton from './ToolButton.vue'

const w = useRelations()
const panOverride = ref(false)
const effectiveTool = computed(() => panOverride.value ? 'pan' : w.tool)
const showCreate = computed(() => !w.locked && w.creationTypes.length > 0)
const selectedRow = computed(() => w.deleting ? undefined : w.active)
const block = computed(() => {
  if (w.conflict) return '请核对最新版本'
  if (w.uncertain) return '请核实写入结果'
  if (w.doc?.submitted) return '已提交的标注只可查看'
  if (w.locked) return '请等待当前操作完成'
  if (w.deleting) return '正在检查删除影响，按 Esc 取消'
  if (w.edit) return '请先确认或取消正在编辑的关系'
  return ''
})
const titles = { help: '关系标注工作台使用帮助', submit: '提交标注', withdraw: '撤回提交',
  documents: '切换文书', reload: '加载最新版本', source: '裁判理由' }
const modal = ref<keyof typeof titles>()
const excludedFromDraft = ref<string>()
const panels = ref<HTMLElement>()
const left = ref(29)
const right = ref(20)
const board = ref<HTMLElement>()
const anchor = ref<Point>()

function resize(side: 'left' | 'right', value: number) {
  if (side === 'left') left.value = Math.min(50, Math.max(18, Math.round(value)))
  else right.value = Math.min(36, Math.max(14, Math.round(value)))
}

function drag(event: PointerEvent, side: 'left' | 'right') {
  if (!(event.currentTarget as Element).hasPointerCapture(event.pointerId)) return
  const panel = panels.value!
  const x = event.clientX - panel.getBoundingClientRect().left - panel.clientLeft
  const percent = x * 100 / panel.clientWidth
  resize(side, side === 'left' ? percent : 100 - percent)
}

function connect(from: Ref, to: Ref, point: Point, options?: EndpointOptions) {
  w.connect(from, to, options)
  if (w.edit) anchor.value = point
}

function pick(item: Ref, point: Point, shift: boolean) {
  const editing = !!w.edit
  w.pick(item, shift)
  if (!editing && w.edit) anchor.value = point
}

function clearSelection() {
  if (!w.edit && !w.deleting) w.select(null)
}

let press: PointerEvent | undefined
function clickBackground(event: MouseEvent) {
  const start = press
  press = undefined
  const target = event.target
  if (!start || start.target !== target || Math.hypot(start.clientX - event.clientX, start.clientY - event.clientY) >= 4) return
  if (target instanceof Element && target.matches(
    '.relation-panels, .board, .panel, .pane-head, .entries, .ledger .empty, .paper-scroll, #source, #source > span:not([data-id])',
  ) && window.getSelection()?.isCollapsed) clearSelection()
}

async function open(id: string) {
  modal.value = undefined
  if (id === w.doc?.id) return
  if (w.dirty && !await w.write('draft')) return
  if (!w.dirty && !w.edit) await w.load(id)
}

function confirm() {
  const action = modal.value
  modal.value = undefined
  if (action === 'submit' || action === 'withdraw') w.write(action)
  if (action === 'reload') w.load(w.doc?.id)
}

function shortcut(e: KeyboardEvent) {
  if (e.repeat && e.key === 'Enter' && e.target instanceof Element && e.target.closest('.remove,.danger')) {
    e.preventDefault()
    return
  }
  if (modal.value || document.querySelector('dialog[open]') || e.defaultPrevented) return
  if (e.isComposing || e.target instanceof Element && e.target.closest('input,textarea,select,[contenteditable],.relation-choices')) return
  if (e.key === 'Escape') {
    if (w.edit) w.cancel()
    else if (w.tool === 'pan') w.setTool('select')
    else if (w.selection.length) w.select(null)
    else w.setTool('select')
    return
  }
  if (!w.edit && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    const key = e.key.toLowerCase()
    if (key === 'v' || key === 'r' || key === 'h') {
      e.preventDefault()
      w.setTool(key === 'r' ? 'quick' : key === 'h' ? 'pan' : 'select')
      return
    }
    if (key === 'enter' && w.creationTypes.length && !w.locked &&
      !(e.target instanceof Element && e.target.closest('button:focus-visible, [role=button]:focus-visible') &&
        !e.target.closest('.entry, .editing [aria-pressed=true]'))) {
      e.preventDefault()
      w.createSelection()
      return
    }
  }
  if (e.key === 'Enter' && w.edit && !w.deleting && !e.repeat &&
    (!(e.target instanceof Element) || !e.target.closest('button,select,[role=button]') ||
      e.target.closest('.kinds [aria-pressed=true]'))) {
    e.preventDefault()
    w.apply()
  }
  if (e.key === 'Delete' && w.active && !w.edit && !e.repeat &&
    !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
    e.preventDefault()
    w.start('delete', [], w.active)
  }
  if (!e.ctrlKey && !e.metaKey) return
  const key = e.key.toLowerCase()
  if (!['s', 'z', 'y'].includes(key)) return
  e.preventDefault()
  if (key === 's') w.write('draft')
  else if (key === 'y' || e.shiftKey) w.redo()
  else w.undo()
}

function unload(e: BeforeUnloadEvent) {
  if (w.dirty || w.edit || w.operation || w.uncertain) {
    e.preventDefault()
    e.returnValue = true
  }
}

watch(() => w.dirty && !w.operation && !w.error && !modal.value && !w.locked && !w.deleting,
  (pending, _, cleanup) => {
    if (!pending) return
    const timer = window.setTimeout(() => w.write('draft'), 30_000)
    cleanup(() => window.clearTimeout(timer))
  })

watch(modal, value => {
  if (value && w.deleting) w.cancel()
})

watch(() => w.operation, (operation, _, cleanup) => {
  if (operation || w.error) {
    excludedFromDraft.value = operation === 'draft' ? w.edit?.partial.id : undefined
  } else if (excludedFromDraft.value) {
    const timer = window.setTimeout(() => { excludedFromDraft.value = undefined }, 3500)
    cleanup(() => window.clearTimeout(timer))
  }
})

watch(() => w.edit, edit => {
  if (edit) return
  excludedFromDraft.value = undefined
  anchor.value = undefined
})

watch(() => w.edit, edit => {
  if (!edit || w.deleting) return
  const editor = panels.value?.querySelector<HTMLElement>('.relation-editor')
  if (w.position < 0) editor?.focus({ preventScroll: true })
}, { flush: 'post' })

onMounted(() => {
  window.addEventListener('keydown', shortcut)
  window.addEventListener('beforeunload', unload)
  w.load()
})

onUnmounted(() => {
  window.removeEventListener('keydown', shortcut)
  window.removeEventListener('beforeunload', unload)
})
</script>

<template>
  <header class="mast row">
    <img src="/mark.svg" alt="" width="34" height="34">
    <strong>法律论证标注</strong><i class="divider" /><StageNav relations />
    <button class="push" @click="modal = 'help'"><BookOpen />帮助</button>
    <i class="divider" /><span class="user row"><UserRound />演示标注者</span>
  </header>
  <template v-if="w.doc">
    <div class="commands row">
      <div class="navigation row">
        <ToolButton v-if="w.documents.length > 1" label="切换文书" class="outline" hint="切换前自动保存草稿"
                    :disabled-reason="w.edit ? '请先确认或取消正在编辑的关系' : w.operation || w.uncertain || w.conflict ? '请先处理当前操作' : ''"
                    @click="modal = 'documents'"><Files />切换文书<ChevronDown /></ToolButton>
        <ToolButton class="case-title" :class="{ outline: w.documents.length === 1 }"
                    :label="w.doc.title" hint="查看裁判理由" @click="modal = 'source'">
          <BookOpen /><span>{{ w.doc.title }}</span>
        </ToolButton>
      </div>
      <div class="relation-actions row">
        <div class="row editing" role="group" aria-label="编辑工具">
          <i class="divider" />
          <ToolButton class="icon" label="撤销" shortcut="Ctrl+Z" hint="撤销上一次关系编辑"
                      :disabled-reason="block || (!w.canUndo ? '暂无可撤销的编辑' : '')" @click="w.undo"><Undo2 /></ToolButton>
          <ToolButton class="icon" label="重做" shortcut="Ctrl+Y" hint="恢复刚撤销的编辑"
                      :disabled-reason="block || (!w.canRedo ? '暂无可恢复的编辑' : '')" @click="w.redo"><Redo2 /></ToolButton>
          <i class="divider" />
          <ToolButton class="icon" label="选择" shortcut="V" hint="单击或拖空白框选，按住 Shift 增减点选或追加框选"
                      :aria-pressed="effectiveTool === 'select'" :disabled-reason="w.edit ? block : ''" @click="w.setTool('select')"><MousePointer2 /></ToolButton>
          <ToolButton class="icon" label="快速新建" shortcut="R" hint="按关系方向依次点选参数，再次点击移除"
                      :aria-pressed="effectiveTool === 'quick'" :disabled-reason="block" @click="w.setTool('quick')"><Zap /></ToolButton>
          <ToolButton class="icon" label="平移" shortcut="H" hint="拖动画布或节点平移视图"
                      :aria-pressed="effectiveTool === 'pan'" :disabled-reason="w.edit ? block : ''" @click="w.setTool('pan')"><Hand /></ToolButton>
          <i v-if="w.quick || showCreate || selectedRow" class="divider" />
          <template v-if="w.quick">
            <ToolButton class="icon" label="确认选择" shortcut="Enter" hint="核对关系类型和参数"
                        :disabled-reason="block || (!w.creationTypes.length ? '请继续选择参数' : '')"
                        @click="w.createSelection"><Check /></ToolButton>
            <ToolButton class="icon" label="清空选择" shortcut="Esc" hint="重新选取参数"
                        :disabled-reason="block || (!w.selection.length ? '尚未选择参数' : '')"
                        @click="w.select(null)"><X /></ToolButton>
          </template>
          <ToolButton v-else-if="showCreate" class="icon" label="新建关系" shortcut="Enter"
                      hint="使用选中对象建立关系" :disabled-reason="block" @click="w.createSelection"><Plus /></ToolButton>
          <RelationTools v-if="selectedRow" :w="w" :row="selectedRow" />
        </div>
      </div>
      <span class="row status push" role="status">
        <CloudOff v-if="w.error" /><CloudCheck v-else-if="!w.dirty && !w.operation && !w.deleting" />{{ w.status }}
        <span v-if="excludedFromDraft" class="draft-note">本次草稿不含 {{ excludedFromDraft }} 未确认的改动</span>
      </span>
      <template v-if="!w.doc.submitted">
        <ToolButton class="outline" label="保存" shortcut="Ctrl+S"
                    hint="只保存已确认的关系。有改动时每 30 秒自动保存。"
                    :disabled-reason="w.operation ? '请等待当前操作完成' : w.locked || w.deleting ? block : ''"
                    @click="w.write('draft')"><Save />保存</ToolButton>
        <ToolButton class="primary" label="提交" hint="提交整份关系标注"
                    :disabled-reason="block || (w.operation ? '请等待当前操作完成' : '')"
                    @click="modal = 'submit'"><Send />提交</ToolButton>
      </template>
      <button v-else-if="w.doc.canWithdraw" class="outline" :disabled="!!w.operation || !!w.uncertain || w.conflict"
              @click="modal = 'withdraw'">撤回提交</button>
    </div>
    <div v-if="w.error || w.conflict" class="alert row" role="alert">
      <span>{{ w.error }}{{ w.conflict ? ' 请核对最新版本，当前修改已保留在本页。' : '' }}
        <template v-if="!w.edit">
          <template v-for="(issue, i) in w.diagnostics" :key="i">
            <button v-if="issue.id" @click="w.select({ kind:'R', id: issue.id })">{{ issue.id }}</button>
            {{ issue.message }}
          </template>
        </template>
      </span>
      <button v-if="w.conflict" class="outline push" @click="modal = 'reload'">加载最新版本</button>
      <button v-else-if="w.uncertain" :disabled="!!w.operation" class="outline push" @click="w.retry">重试并核实</button>
      <button v-else class="icon push" aria-label="关闭提示" @click="w.error = ''; w.refresh()"><X /></button>
    </div>
    <main ref="panels" class="relation-panels" :style="{ '--left': left + '%', '--right': right + '%' }"
          @pointerdown="press = $event" @click="clickBackground">
      <RelationBasis :key="w.doc.id" :w="w" />
      <div role="separator" tabindex="0" aria-label="调整命题与图宽度" aria-orientation="vertical"
           :aria-valuenow="left" :aria-valuemin="18" :aria-valuemax="50" class="handle"
           @pointerdown="($event.currentTarget as Element).setPointerCapture($event.pointerId)"
           @pointermove="drag($event, 'left')" @dblclick="left = 29"
           @keydown.left.prevent="resize('left', left - 2)" @keydown.right.prevent="resize('left', left + 2)">
        <GripVertical />
      </div>
      <div class="board" ref="board">
        <RelationGraph :key="w.doc.id" :inert="w.deleting" :propositions="w.propositions" :rows="w.table.rows" :draft="w.graphPreview"
                       :types="w.doc.types" :selected="w.selected" :selection="w.edit && w.selected ? [w.selected] : w.selection"
                       :hand="w.tool === 'pan' && !w.edit" :quick="w.quick && !w.edit" :readonly="w.locked || !!w.edit || w.quick"
                       :ports="w.ports" :can-connect="w.canConnect"
                       :arguments="w.edit?.partial.args" :candidates="w.choices" :unordered="w.type && !w.type.ordered"
                       @pan-override="panOverride = $event" @select="pick" @select-many="w.selectMany" @connect="connect" @clear="clearSelection">
          <div class="selection row" v-if="!w.edit && !w.locked && (w.quick || w.selection.length)">
            <span role="status">
              <template v-if="w.selection.length">已选 {{ w.selection.map(item => item.id).join('、') }}，</template>
              <template v-if="w.quick">{{ !w.choices?.length ? '暂无可用起点' : w.creationTypes.length
                ? '继续点选或按 Enter 新建' : w.selection.length ? '按方向点选下一项' : '点选起点，灰色对象不可选' }}</template>
              <template v-else>{{ w.creationTypes.length ? '按 Enter 新建关系' : '按住 Shift 增减选择' }}</template>
            </span>
            <button v-if="!w.quick" class="push" @click="w.select(null)">取消选中<X /></button>
          </div>
        </RelationGraph>
        <RelationEditor v-if="w.edit" tabindex="-1" :w="w" :board="board!" :anchor="anchor" />
      </div>
      <div role="separator" tabindex="0" aria-label="调整图与关系列表宽度" aria-orientation="vertical"
           :aria-valuenow="right" :aria-valuemin="14" :aria-valuemax="36" class="handle"
           @pointerdown="($event.currentTarget as Element).setPointerCapture($event.pointerId)"
           @pointermove="drag($event, 'right')" @dblclick="right = 20"
           @keydown.left.prevent="resize('right', right + 2)" @keydown.right.prevent="resize('right', right - 2)">
        <GripVertical />
      </div>
      <RelationLedger :key="'ledger-' + w.doc.id" :w="w" />
    </main>
  </template>
  <div v-else class="empty">
    <strong>{{ w.error || (w.operation ? '正在加载文书…' : '暂无分配的文书') }}</strong>
    <button v-if="!w.operation" class="outline" @click="w.load()">重新加载</button>
  </div>
  <Modal v-if="modal" :title="titles[modal]" @close="modal = undefined">
    <template v-if="modal === 'documents'">
      <p>切换前会自动保存当前草稿。</p>
      <button v-for="doc in w.documents" :key="doc.id" class="modal-choice" @click="open(doc.id)">
        <Check v-if="doc.id === w.doc?.id" />{{ doc.title }}<span class="push">{{ doc.submitted ? '已提交' : '未提交' }}</span>
      </button>
    </template>
    <template v-else-if="modal === 'source' && w.doc">
      <strong>{{ w.doc.title }}</strong>
      <p class="source-text">{{ Array.from(w.doc.text).slice(w.doc.range.start,w.doc.range.end).join('') }}</p>
    </template>
    <template v-else-if="modal === 'help'">
      <h3>从命题终版建立关系</h3>
      <p>本次演示使用独立的只读命题终版。选择工具（V）下，可在列表、原文或图上单击选择，按住 Shift 增减选择，拖动图中空白框选，按住 Shift 框选追加。点击空白清空。选好参数后点击加号或按 Enter 新建关系，也可以在图上拖出连线。</p>
      <p>快速新建（R）会沿用顺序合法的选择。按方向点选下一项，再次点选可移除。可继续添加成员时，点击勾号或按 Enter 打开浮窗，否则自动打开。叉号清空选择。核对类型和参数后按 Enter 确认，点击已填位置可重新选取。按 Esc 依次取消编辑、清空选择、退出快速新建。</p>
      <p>拖动已选节点可以整体移动选中内容。使用平移工具（H）拖动视图。也可右键拖动，或按住空格左键拖动，暂时平移视图。</p>
      <p>合框时从具体命题编号拖出，或拖到相应编号。一个符号代表多条可引用的关系时，在浮窗中选定要引用的关系。</p>
      <p>选中一条关系后，可在顶部工具栏添加成员、修改或删除。建立外层关系时，将已有关系整体选作参数。按 Delete 或点击关系列表的垃圾桶也可删除。删除不影响其他关系时立即生效，有影响时会弹窗请你确认。按 Esc 取消当前编辑，Ctrl+Z 撤销，Ctrl+Y 重做。</p>
      <h3>关系类型</h3>
      <p v-for="t in w.doc?.types" :key="t.code"><strong>{{ t.code }} {{ t.name }}</strong>　{{ t.description }}</p>
      <h3>保存和提交</h3>
      <p>已确认的关系有改动时，每 30 秒自动保存，也可按 Ctrl+S 保存。请先确认或取消正在编辑的关系，再提交。阶段结束后不能撤回。</p>
      <p v-if="w.doc">指南 {{ w.doc.guideVersion }}　标签体系 {{ w.doc.labelVersion }}</p>
    </template>
    <p v-else-if="modal === 'submit'">确认提交《{{ w.doc?.title }}》的关系标注？{{ w.table.rows.length ? '共 ' + w.table.rows.length + ' 条关系。' : '本次结果不含关系。' }}提交后内容只读，阶段结束后无法撤回。</p>
    <p v-else-if="modal === 'withdraw'">撤回后可继续编辑。修改完成后请重新提交。</p>
    <p v-else>将丢弃本页尚未保存的修改，并载入服务器上的最新内容。此操作无法撤销。</p>
    <template v-if="['submit','withdraw','reload'].includes(modal)" #actions>
      <button @click="modal = undefined">取消</button>
      <button class="primary" @click="confirm">{{ modal === 'submit' ? '确认提交' : modal === 'withdraw' ? '确认撤回' : '确认加载' }}</button>
    </template>
  </Modal>
</template>

<style scoped>
.navigation, .case-title { min-width: 0 }
.commands { flex: none; position: relative }
.draft-note {
  position: absolute; z-index: 3; right: var(--pad); top: 100%; pointer-events: none;
  padding: 5px 10px; border-radius: 6px; color: #96580b; background: #fff3d9;
}
.relation-actions, .status { flex: none; white-space: nowrap }
.case-title span { overflow: hidden; text-overflow: ellipsis }
.relation-panels {
  flex: 1; min-height: 0; display: grid; border: solid transparent; border-width: var(--gap) var(--pad);
  --side-space: calc(100% - 2 * var(--gap) - 360px);
  --ledger-size: clamp(166px, var(--right), var(--side-space) - 246px);
  grid-template-columns: clamp(246px, var(--left), var(--side-space) - var(--ledger-size))
    var(--gap) minmax(0, 1fr) var(--gap) var(--ledger-size);
  grid-template-rows: minmax(0, 1fr);
}
.board { min-width: 0; position: relative; display: flex; flex-direction: column; gap: 8px }
.relation-graph { flex: 1; min-height: 0 }
.selection {
  position: absolute; inset: 0 0 auto; pointer-events: none;
  padding: 0 10px; color: var(--teal); background: var(--soft); font-size: 13px;
}
.selection span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; line-height: 28px }
.selection button { pointer-events: auto; min-height: 28px }
.selection + :deep(.graph-preview.above) { top: 38px }
@container (max-width: 350px) {
  .selection { padding: 0 4px; gap: 4px; font-size: 12px }
  .selection button { padding: 0 3px }
}
.source-text { font-size: 17px; padding-top: 12px }
@media (min-width: 761px) {
  .handle { display: grid }
}
@media (max-width: 1000px) {
  .commands { flex-wrap: wrap; padding-block: 6px; row-gap: 5px }
  .relation-actions { order: 1; width: 100%; gap: 4px }
  .relation-actions .editing { width: auto; gap: 4px }
  .relation-actions > .editing:first-child > .divider:first-child { display: none }
}
@media (max-width: 440px) {
  .relation-actions .editing { gap: 2px }
  .relation-actions :deep(.icon) { width: 32px }
}
@media (max-width: 360px) {
  .relation-actions :deep(.icon) { width: 28px }
}
@media (max-width: 760px) {
  .relation-panels { display: flex; flex-direction: column; overflow: auto; border-width: 8px; gap: 8px }
  .board { flex: none }
  .relation-graph { flex: none; height: 44dvh; min-height: 290px }
  .basis { flex: none; height: 50dvh }
  .case-title:not(.outline) { padding-inline: 0 }
}
</style>
