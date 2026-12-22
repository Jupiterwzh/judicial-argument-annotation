<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch, ref } from 'vue'
import { ArrowLeftRight, Check, GripHorizontal, Plus, X } from '@lucide/vue'
import { expression, reading } from './core/relations'
import { slotAt } from './core/arguments'
import type { RelationWorkbench } from './core/useRelations'
import type { Point } from './graph/layout'
import { editorPosition } from './editorPosition'
import Modal from './Modal.vue'

const { w, board, anchor } = defineProps<{
  w: RelationWorkbench
  board: HTMLElement
  anchor?: Point
}>()
const verbs = { add: '新建', replace: '修改', delete: '删除' }
const panel = ref<HTMLElement>()
const partial = computed(() => w.edit!.partial)
const args = computed(() => partial.value.args)
const body = ref<HTMLElement>()
const mayAdd = computed(() => w.canAppend(partial.value))
const previewReading = computed(() => {
  const draft = w.graphPreview
  const row = draft?.rows.find((r) => r.id === draft.id)
  return draft && row ? reading(row, draft.rows, w.doc!.types) : undefined
})
const options = computed(() =>
  args.value.map((arg, i) => {
    const slot = slotAt(w.type!, i)
    const name = slot.name + (w.type!.ordered ? '' : i + 1)
    const row = arg?.kind === 'R' && w.table.rows.find((r) => r.id === arg.id)
    const text = row
      ? expression(row, w.table.rows)
      : w.propositions.find((p) => p.id === arg?.id)?.text
    const hint = row ? reading(row, w.table.rows, w.doc!.types) : text
    const choices =
      w.endpointChoices[i]?.map((item) => {
        const relation = item.kind === 'R' && w.table.rows.find((r) => r.id === item.id)
        return {
          item,
          formula: relation && expression(relation),
          title: relation
            ? reading(relation, w.table.rows, w.doc!.types)
            : w.propositions.find((p) => p.id === item.id)?.text,
        }
      }) ?? []
    return { name, arg, text, hint, choices }
  }),
)

let observer: ResizeObserver | undefined
let moved: Point | undefined
let offset: Point | undefined

function place() {
  const element = panel.value
  if (!element) return
  const bounds = board.getBoundingClientRect()
  element.style.maxWidth = bounds.width + 'px'
  const viewport = { width: document.documentElement.clientWidth, height: window.innerHeight }
  const { x, y } = editorPosition(bounds, element.getBoundingClientRect(), viewport, anchor, moved)
  element.style.left = x + 'px'
  element.style.top = y + 'px'
}

function startDrag(event: PointerEvent) {
  if (!event.isPrimary || event.button !== 0) return
  const rect = panel.value!.getBoundingClientRect()
  offset = { x: event.clientX - rect.left, y: event.clientY - rect.top }
  const handle = event.currentTarget as Element
  handle.setPointerCapture(event.pointerId)
}

function drag(event: PointerEvent) {
  if (
    !offset ||
    !event.isPrimary ||
    !(event.currentTarget as Element).hasPointerCapture(event.pointerId)
  )
    return
  moved = { x: event.clientX - offset.x, y: event.clientY - offset.y }
  place()
}

onMounted(() => {
  if (!panel.value) return
  place()
  observer = new ResizeObserver(place)
  observer.observe(board)
  observer.observe(panel.value)
  window.addEventListener('resize', place)
})

onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener('resize', place)
})

watch(
  () => w.position,
  (i) => {
    if (i >= 0)
      body.value?.querySelector('[aria-pressed=true].slot')?.scrollIntoView({ block: 'nearest' })
  },
  { flush: 'post', immediate: true },
)

const effects = computed(() => {
  const result = w.preview
  if (!result) return []
  return [
    { title: '连带删除', ids: result.cascaded, rows: w.table.rows },
    { title: '保留，请复核', ids: result.review, rows: result.rows },
  ].map(({ title, ids, rows }) => ({
    title,
    rows,
    items: rows.filter((row) => ids.includes(row.id)),
  }))
})
</script>

<template>
  <Modal v-if="w.deleting && w.preview && !w.checking" title="确认删除关系" @close="w.cancel">
    <h3>直接删除</h3>
    <p class="formula"
      ><b>{{ partial.id }}</b
      >{{ expression(partial, w.table.rows) }}</p
    >
    <template v-for="group in effects" :key="group.title">
      <template v-if="group.items.length">
        <h3>{{ group.title }}</h3>
        <p v-for="row in group.items" :key="row.id" class="formula">
          <b>{{ row.id }}</b>{{ expression(row, group.rows) }}
        </p>
      </template>
    </template>
    <template #actions>
      <button autofocus @click="w.cancel">取消</button>
      <button class="primary danger" :disabled="w.locked" @click="w.apply">确认删除</button>
    </template>
  </Modal>
  <section
    v-else-if="w.edit && !w.deleting && w.type"
    ref="panel"
    class="relation-editor panel floating"
    aria-label="关系编辑"
  >
    <header class="row" title="拖动标题栏移动浮窗" @pointerdown="startDrag" @pointermove="drag">
      <GripHorizontal />
      <h2>{{ verbs[w.edit.action] }} {{ partial.id }}</h2>
      <strong :title="previewReading">{{ expression(partial, w.table.rows) }}</strong>
    </header>
    <div ref="body" class="editor-body">
      <div class="row kinds" role="group" aria-label="关系类型">
        <button
          v-for="t in w.alternatives"
          :key="t.code"
          :aria-pressed="w.type.code === t.code"
          :disabled="w.locked"
          :title="t.description"
          @click="w.changeType(t.code)"
        >
          {{ t.name }}
        </button>
        <span class="meaning" :title="w.type.description">{{ w.type.description }}</span>
        <button
          v-if="w.reversible"
          class="push"
          :disabled="w.locked"
          @click="w.setArgs([...args].reverse())"
        >
          <ArrowLeftRight />调换方向
        </button>
        <button v-if="mayAdd" class="push" :disabled="w.locked" @click="w.setArgs([...args, null])"
          ><Plus />添加成员</button
        >
      </div>
      <div class="arguments">
        <div v-for="({ name, arg, text, hint, choices }, i) in options" :key="i">
          <div class="argument row">
            <button
              class="slot"
              :aria-label="'参数 ' + (i + 1)"
              :aria-pressed="w.position === i"
              :title="hint || '选取' + name"
              :disabled="w.locked"
              @click="w.targetPosition(i)"
            >
              <span>{{ name }}</span>
              <b>{{ arg?.id }}</b>
              <span class="description">{{
                text || (choices.length ? '请选择要引用的关系' : '点击命题或关系')
              }}</span>
            </button>
            <button
              v-if="arg || w.withoutArgument(i)"
              class="icon"
              :aria-label="'移除参数 ' + (i + 1)"
              :disabled="w.locked"
              @click="w.setArgs(w.withoutArgument(i)!)"
              ><X
            /></button>
          </div>
          <div
            v-if="choices.length > 1"
            class="endpoints row"
            role="group"
            :aria-label="name + '可选对象'"
          >
            <span v-if="arg">共用符号</span>
            <button
              v-for="{ item, formula, title } in choices"
              :key="item.id"
              :title="title"
              :aria-label="'选用 ' + item.id"
              :aria-pressed="arg?.id === item.id"
              :disabled="w.locked"
              @click="w.chooseEndpoint(i, item)"
            >
              {{ item.id }}<span v-if="formula && !arg">{{ formula }}</span>
            </button>
          </div>
        </div>
      </div>
      <div aria-live="polite">
        <template v-if="w.diagnostics.length">
          <div v-for="(issue, i) in w.diagnostics" :key="i" class="problem">
            <button
              v-if="issue.id && w.table.rows.some((row) => row.id === issue.id)"
              @click="w.select({ kind: 'R', id: issue.id })"
              >{{ issue.id }}</button
            >
            {{ issue.message }}
          </div>
          <button :disabled="w.locked" @click="w.refresh">重新校验</button>
        </template>
        <template v-else-if="w.preview">
          <template v-for="group in effects" :key="group.title">
            <div v-if="group.items.length" class="impact">
              <strong>{{ group.title }}</strong>
              <button
                v-for="row in group.items"
                :key="row.id"
                @click="w.select({ kind: 'R', id: row.id })"
              >
                {{ row.id }}&#x3000;{{ expression(row, group.rows) }}
              </button>
            </div>
          </template>
        </template>
      </div>
    </div>
    <footer class="row">
      <p v-if="w.checking">正在校验…</p>
      <p v-else-if="w.operation === 'draft'">保存后将重新校验。</p>
      <p v-else-if="w.position >= 0">请选取{{ options[w.position].name }}</p>
      <button class="push" title="Esc" @click="w.cancel">取消</button>
      <button
        class="primary"
        title="Enter"
        :disabled="w.locked || w.checking || !w.preview || !!w.diagnostics.length"
        @click="w.apply"
        ><Check />确认{{ verbs[w.edit.action] }}</button
      >
    </footer>
  </section>
</template>

<style scoped>
.relation-editor {
  min-height: 0;
  flex: none;
  border-color: #84bbb4;
  container-type: inline-size;
}
.floating {
  position: fixed;
  z-index: 2;
  width: min(500px, 100% - 16px);
  max-height: min(350px, 60dvh);
  box-shadow: 0 5px 22px #172f4430;
}
.floating header {
  cursor: grab;
  user-select: none;
  touch-action: none;
}
.floating header:active {
  cursor: grabbing;
}
header,
footer {
  flex: none;
  padding: 7px 12px;
  gap: 8px;
}
header {
  background: var(--soft);
  color: var(--teal);
  flex-wrap: wrap;
}
h2 {
  font-size: 14px;
}
header strong {
  overflow-wrap: anywhere;
  font:
    600 15px/1.45 Consolas,
    monospace;
  max-height: 44px;
  overflow: auto;
}
.editor-body {
  padding-inline: 12px;
  overflow: auto;
  scrollbar-width: thin;
}
.kinds {
  gap: 4px;
  flex-wrap: wrap;
  margin-block: 7px;
}
.kinds button {
  padding: 0 10px;
  min-height: 30px;
  border-color: var(--line);
}
.kinds button.push {
  color: var(--teal);
  border-color: transparent;
  font-size: 13px;
  padding: 0 4px;
}
.meaning {
  flex: 1;
  margin-inline: 5px;
  color: var(--gray);
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.kinds [aria-pressed='true'] {
  background: var(--soft);
  border-color: var(--teal);
  color: var(--teal);
}
.arguments {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(232px, 100%), 1fr));
  gap: 6px;
}
.argument {
  position: relative;
}
.slot {
  width: 100%;
  padding: 5px 8px;
  padding-right: 26px;
  gap: 6px;
  justify-content: start;
  border-color: var(--line);
  font-size: 13px;
}
.slot span:first-child {
  color: var(--gray);
}
.slot b {
  color: var(--teal);
}
.slot[aria-pressed='true'] {
  background: var(--soft);
  border-color: var(--teal);
}
.description {
  min-width: 0;
  text-overflow: ellipsis;
  overflow: hidden;
}
.endpoints {
  flex-wrap: wrap;
  gap: 4px;
  color: var(--gray);
  font-size: 13px;
  margin-top: 4px;
}
.endpoints button {
  min-height: 26px;
  max-width: 100%;
  padding-inline: 7px;
  color: var(--teal);
  border-color: var(--line);
}
.endpoints button[aria-pressed='true'] {
  background: var(--soft);
  border-color: var(--teal);
  font-weight: 600;
}
.endpoints button span {
  font-family: Consolas, monospace;
  white-space: normal;
  overflow-wrap: anywhere;
}
.icon {
  position: absolute;
  right: 1px;
  color: var(--gray);
  width: 25px;
}
.icon svg {
  width: 15px;
}
footer {
  font-size: 13px;
  color: var(--gray);
  gap: 4px;
}
footer .primary {
  min-height: 32px;
}
.problem,
.impact {
  margin-top: 5px;
  color: var(--gray);
  font-size: 13px;
}
.problem {
  color: #983624;
}
.problem button {
  display: inline-flex;
  text-decoration: underline;
}
.impact {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0 8px;
}
.impact button {
  text-align: left;
  overflow-wrap: anywhere;
  white-space: normal;
  padding: 0 4px;
  min-height: 26px;
}
.formula {
  display: flex;
  align-items: baseline;
  gap: 10px;
  overflow-wrap: anywhere;
  font:
    15px/1.55 Consolas,
    monospace;
}
.formula b {
  flex: none;
  color: var(--ink);
}
.danger {
  background: #a33222;
  border-color: #a33222;
}
.danger:enabled:hover {
  background: #892719;
}
@container (max-width: 475px) {
  .meaning {
    display: none;
  }
  .arguments {
    grid-template-columns: 1fr;
  }
  .kinds button {
    padding-inline: 6px;
    font-size: 13px;
  }
}
</style>
