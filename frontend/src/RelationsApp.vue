<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { BookOpen, Check, ChevronDown, ClipboardList, CloudCheck, CloudOff, Files, GripVertical,
  ListTree, Pencil, Plus, Redo2, Save, Send, Trash2, Undo2, UserRound, X } from '@lucide/vue'
import { useRelations } from './core/useRelations'
import { expression, type Ref } from './core/relations'
import { useLabelStyles } from './labelStyle'
import Modal from './Modal.vue'
import RelationEditor from './RelationEditor.vue'
import RelationGraph from './graph/RelationGraph.vue'
import StageNav from './StageNav.vue'
import ToolButton from './ToolButton.vue'

const w = useRelations()
const styles = useLabelStyles(w)
const active = computed(() => w.table.rows.find(row => row.id === w.selected?.id))
const block = computed(() => {
  if (w.conflict) return '请核对最新版本'
  if (w.uncertain) return '请核实写入结果'
  if (w.doc?.submitted) return '已提交的标注只可查看'
  if (w.locked) return '请等待当前操作完成'
  if (w.edit) return '请先确认或取消正在编辑的关系'
  return ''
})
const titles = { help: '关系标注工作台使用帮助', submit: '提交标注', withdraw: '撤回提交',
  documents: '切换文书', reload: '加载最新版本', source: '裁判理由' }
const modal = ref<keyof typeof titles>()
const panels = ref<HTMLElement>()
const widths = ref({ left: 26, right: 28 })

function resize(side: 'left' | 'right', value: number) {
  const other = widths.value[side === 'left' ? 'right' : 'left']
  widths.value[side] = Math.min(64 - other, Math.max(19, Math.round(value)))
}

function drag(event: PointerEvent, side: 'left' | 'right') {
  if (!(event.currentTarget as Element).hasPointerCapture(event.pointerId)) return
  const box = panels.value!.getBoundingClientRect()
  const pct = (event.clientX - box.left) * 100 / box.width
  resize(side, side === 'left' ? pct : 100 - pct)
}

function connect(from: Ref, to: Ref) {
  w.start('add', [from, to])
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
  if (modal.value || document.querySelector('dialog[open]') || e.defaultPrevented) return
  if (e.key === 'Escape') {
    if (w.edit) w.cancel()
    else w.select(null)
  }
  if (e.key === 'Delete' && active.value) w.start('delete', [], active.value)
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

watch(() => w.dirty && !w.operation && !w.error && !modal.value && !w.locked,
  (pending, _, cleanup) => {
    if (!pending) return
    const timer = window.setTimeout(() => w.write('draft'), 30_000)
    cleanup(() => window.clearTimeout(timer))
  })

watch(() => w.selected, () => {
  panels.value?.querySelector('article.selected')?.scrollIntoView({ block: 'nearest' })
}, { flush: 'post' })

watch(() => !!w.edit, editing => {
  if (editing) panels.value?.querySelector('.relation-editor')?.scrollIntoView({ block: 'nearest' })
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
        <button class="case-title" :title="w.doc.title" @click="modal = 'source'">
          <BookOpen /><span>{{ w.doc.title }}</span>
        </button>
      </div>
      <div class="row editing" role="group" aria-label="编辑工具">
        <i class="divider" />
        <ToolButton class="icon" label="撤销" shortcut="Ctrl+Z" hint="撤销上一次关系编辑"
                    :disabled-reason="block || (!w.canUndo ? '暂无可撤销的编辑' : '')" @click="w.undo"><Undo2 /></ToolButton>
        <ToolButton class="icon" label="重做" shortcut="Ctrl+Y" hint="恢复刚撤销的编辑"
                    :disabled-reason="block || (!w.canRedo ? '暂无可恢复的编辑' : '')" @click="w.redo"><Redo2 /></ToolButton>
        <i class="divider" />
        <ToolButton label="新建关系" hint="选择命题或已有关系作为参数" :disabled-reason="block"
                    @click="w.start('add', w.selected ? [w.selected] : [])"><Plus />新建关系</ToolButton>
        <ToolButton class="icon" label="修改关系" hint="修改类型、方向或参数"
                    :disabled-reason="block || (!active ? '请先选中一条关系' : '')"
                    @click="w.start('replace', [], active)"><Pencil /></ToolButton>
        <ToolButton class="icon remove" label="删除关系" shortcut="Delete" hint="预览删除对其他关系的影响"
                    :disabled-reason="block || (!active ? '请先选中一条关系' : '')"
                    @click="w.start('delete', [], active)"><Trash2 /></ToolButton>
      </div>
      <span class="row status push" role="status">
        <CloudOff v-if="w.error" /><CloudCheck v-else-if="!w.dirty && !w.operation" />{{ w.status }}
      </span>
      <template v-if="!w.doc.submitted">
        <ToolButton class="outline" label="保存" shortcut="Ctrl+S"
                    hint="只保存已确认的关系。有改动时每 30 秒自动保存。"
                    :disabled-reason="w.operation ? '请等待当前操作完成' : w.locked ? block : ''"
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
    <main ref="panels" class="relation-panels" :style="{ '--left': widths.left + '%', '--right': widths.right + '%' }">
      <section class="panel basis" aria-label="命题终版">
        <header class="row pane-head">
          <ClipboardList /><h2>命题终版</h2><span class="count">{{ w.propositions.length }}</span>
          <button class="push" @click="modal = 'source'">查看原文</button>
        </header>
        <div class="entries">
          <article v-for="p in w.propositions" :key="p.id" :class="{ selected: w.selected?.id === p.id }"
                   :style="styles.get(p.label)">
            <button class="entry" @click="w.select({ kind: 'P', id: p.id })">
              <span class="row">
                <b class="badge">{{ p.id }}</b>
                <span class="tag" v-for="code in p.labels" :key="code">{{ w.labels.find(l => l.code === code)?.name }}</span>
                <span v-if="w.table.roles[p.id]" class="role push">{{ w.table.roles[p.id] }}</span>
              </span>
              <span class="excerpt">{{ p.text }}</span>
            </button>
          </article>
        </div>
      </section>
      <div v-for="side in (['left','right'] as const)" :key="side" role="separator" tabindex="0"
           :aria-label="side === 'left' ? '调整命题与图宽度' : '调整图与关系列表宽度'" aria-orientation="vertical"
           :aria-valuenow="widths[side]" :aria-valuemin="19" :aria-valuemax="45" class="handle" :class="side"
           @pointerdown="($event.currentTarget as Element).setPointerCapture($event.pointerId)"
           @pointermove="drag($event, side)" @dblclick="widths[side] = side === 'left' ? 26 : 28"
           @keydown.left.prevent="resize(side, widths[side] + (side === 'left' ? -2 : 2))"
           @keydown.right.prevent="resize(side, widths[side] + (side === 'left' ? 2 : -2))">
        <GripVertical />
      </div>
      <RelationGraph :key="w.doc.id" :propositions="w.propositions" :rows="w.table.rows"
                     :types="w.doc.types" :selected="w.selected" :readonly="w.locked || !!w.edit"
                     @select="w.select" @connect="connect" />
      <section class="panel ledger" aria-label="关系列表">
        <header class="row pane-head">
          <ListTree /><h2>关系列表</h2><span class="count">{{ w.table.rows.length }}</span>
          <span class="push" v-if="w.doc.submitted">只读</span>
        </header>
        <div class="entries" v-if="w.table.rows.length || !w.edit">
          <article v-for="row in w.table.rows" :key="row.id" :class="{ selected: active?.id === row.id }">
            <button class="entry" @click="w.select({ kind: 'R', id: row.id })">
              <span class="row">
                <b class="badge">{{ row.id }}</b>
                <strong>{{ w.doc.types.find(t => t.code === row.type)?.name }}</strong>
                <span class="formula">{{ expression(row) }}</span>
              </span>
              <span v-if="active?.id === row.id && row.args.some(a => a.kind === 'R')" class="excerpt formula">
                {{ expression(row, w.table.rows) }}
              </span>
            </button>
            <div v-if="active?.id === row.id && !w.edit && !w.locked" class="row row-actions">
              <button @click="w.start('replace', [], row)"><Pencil />修改</button>
              <button @click="w.start('add', [{kind:'R', id:row.id}])"><Plus />作为参数</button>
              <button class="push" @click="w.start('delete', [], row)"><Trash2 />删除</button>
            </div>
          </article>
          <div v-if="!w.table.rows.length" class="empty">
            <ListTree /><strong>暂无关系</strong>
            <p v-if="!w.doc.submitted">在图中从一个命题拖到另一个命题，或点击“新建关系”选择参数。</p>
          </div>
        </div>
        <RelationEditor v-if="w.edit" :w="w" />
      </section>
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
      <p>本次演示使用独立的只读命题终版。点击命题或关系可在图和列表间定位。图中拖动连线，或点击“新建关系”选择参数。先确认内层关系，再从参数列表中选取它。合框中的命题仍按各自的编号选取。</p>
      <p>选中一条关系后可修改或删除。核对完整表达式和受影响的关系后确认。按 Esc 取消当前编辑，Ctrl+Z 撤销，Ctrl+Y 重做。</p>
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
.case-title span { overflow: hidden; text-overflow: ellipsis; font-weight: 600 }
.relation-panels {
  flex: 1; min-height: 0; display: grid; margin: var(--gap) var(--pad);
  grid-template-columns: max(244px, var(--left)) var(--gap) minmax(0, 1fr) var(--gap) max(310px, var(--right));
  grid-template-rows: minmax(0,1fr);
  grid-template-areas: "basis left graph right ledger";
}
.basis { grid-area: basis }
.left { grid-area: left }
.right { grid-area: right }
.relation-graph { grid-area: graph }
.ledger { grid-area: ledger; --tag: var(--teal); --tint: var(--soft) }
.ledger:has(.relation-editor):not(:has(article)) .relation-editor { max-height: none; border-top: 0 }
.basis .pane-head button, .row-actions { color: var(--teal); font-size: 13px }
.basis .entry { padding: 10px 12px }
.role { font-size: 12px; color: var(--teal); font-weight: 600 }
.formula { font: 15px/1.45 Consolas, monospace; overflow-wrap: anywhere; white-space: normal }
.row-actions { padding: 0 6px 6px; gap: 0 }
.row-actions button { padding-inline: 6px }
.row-actions button:last-child { color: #a33222 }
.empty p { max-width: 17em }
.empty .lucide { width: 34px; height: 34px; color: #95a9b7 }
.source-text { font-size: 17px; padding-top: 12px }
@media (max-width: 980px) {
  .relation-panels { margin: 8px; gap: 8px; grid-template-columns: minmax(0,1fr) minmax(310px, 42%);
    grid-template-rows: minmax(0,3fr) minmax(0,2fr); grid-template-areas: "graph ledger" "basis ledger" }
  .handle { display: none }
}
@media (max-width: 700px) {
  .relation-panels { display: flex; flex-direction: column; overflow: auto }
  .relation-graph { flex: none; height: 44dvh; min-height: 275px }
  .basis { order: 2; flex: none; height: 48dvh }
  .ledger { flex: none; max-height: 75dvh; min-height: 130px }
  .ledger:has(.relation-editor) { height: 70dvh }
  .navigation { flex: 1 }
  .case-title { padding-inline: 0 }
}
</style>
