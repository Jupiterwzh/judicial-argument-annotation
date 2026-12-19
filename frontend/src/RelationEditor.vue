<script setup lang="ts">
import { computed, watch, ref } from 'vue'
import { ArrowLeftRight, Check, Plus, X } from '@lucide/vue'
import { expression, reading } from './core/relations'
import { slotAt } from './core/arguments'
import type { RelationWorkbench } from './core/useRelations'
import Modal from './Modal.vue'

const { w } = defineProps<{ w: RelationWorkbench }>()
const verbs = { add: '新建', replace: '修改', delete: '删除' }
const partial = computed(() => w.edit!.partial)
const args = computed(() => partial.value.args)
const body = ref<HTMLElement>()
const mayAdd = computed(() => args.value.length < (w.type!.max ?? Infinity))
const options = computed(() => args.value.map((arg, i) => {
  const slot = slotAt(w.type!, i)
  const name = slot.name + (w.type!.ordered ? '' : i + 1)
  const row = arg?.kind === 'R' && w.table.rows.find(r => r.id === arg.id)
  const text = row ? expression(row, w.table.rows) : w.propositions.find(p => p.id === arg?.id)?.text
  const hint = row ? reading(row, w.table.rows, w.doc!.types) : text
  return { name, arg, text, hint }
}))

function remove(index: number) {
  const next = args.value.slice()
  if (args.value.length > w.type!.min) next.splice(index, 1)
  else next[index] = null
  w.setArgs(next)
}

watch(() => w.position, i => {
  if (i >= 0) body.value?.querySelector('[aria-pressed=true].slot')?.scrollIntoView({ block: 'nearest' })
}, { flush: 'post', immediate: true })

const effects = computed(() => {
  const result = w.preview
  if (!result) return []
  return [
    { title: '连带删除', ids: result.cascaded, rows: w.table.rows },
    { title: '保留，请复核', ids: result.review, rows: result.rows },
  ].map(({ title, ids, rows }) => ({ title, rows, items: rows.filter(row => ids.includes(row.id)) }))
})
</script>

<template>
  <Modal v-if="w.deleting && w.preview && !w.checking" title="确认删除关系" @close="w.cancel">
    <h3>直接删除</h3>
    <p class="formula"><b>{{ partial.id }}</b>{{ expression(partial, w.table.rows) }}</p>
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
  <section v-else-if="w.edit && !w.deleting && w.type" class="relation-editor panel" aria-label="关系编辑">
    <header class="row">
      <h2>{{ verbs[w.edit.action] }} {{ partial.id }}</h2>
      <strong>{{ expression(partial, w.table.rows) }}</strong>
      <span class="pending push">未确认，不随草稿保存</span>
    </header>
    <div ref="body" class="editor-body">
      <div class="row kinds" role="group" aria-label="关系类型">
        <button v-for="t in w.alternatives" :key="t.code" :aria-pressed="w.type.code === t.code"
                :disabled="w.locked" :title="t.description" @click="w.changeType(t.code)">
          {{ t.name }}
        </button>
        <span class="meaning" :title="w.type.description">{{ w.type.description }}</span>
        <button v-if="w.reversible" class="push"
                :disabled="w.locked" @click="w.setArgs([...args].reverse())">
          <ArrowLeftRight />调换方向
        </button>
        <button v-if="mayAdd" class="push" :disabled="w.locked || args.includes(null)"
                @click="w.setArgs([...args, null])"><Plus />添加成员</button>
      </div>
      <div class="arguments">
        <div v-for="({ name, arg, text, hint }, i) in options" :key="i" class="argument row">
          <button class="slot" :aria-label="'参数 ' + (i + 1)" :aria-pressed="w.position === i"
                  :title="hint || '选取' + name" :disabled="w.locked" @click="w.targetPosition(i)">
            <span>{{ name }}</span>
            <b>{{ arg?.id }}</b>
            <span class="description">{{ text || '点击命题或关系' }}</span>
          </button>
          <button v-if="arg || args.length > w.type.min" class="icon" :aria-label="'移除参数 ' + (i + 1)"
                  :disabled="w.locked" @click="remove(i)"><X /></button>
        </div>
      </div>
      <div aria-live="polite">
        <p v-if="w.hint" class="problem">{{ w.hint }}</p>
        <template v-if="w.diagnostics.length">
          <div v-for="(issue, i) in w.diagnostics" :key="i" class="problem">
            <button v-if="issue.id && w.table.rows.some(row => row.id === issue.id)"
                    @click="w.select({kind:'R', id:issue.id})">{{ issue.id }}</button>
            {{ issue.message }}
          </div>
          <button :disabled="w.locked" @click="w.refresh">重新校验</button>
        </template>
        <template v-else-if="w.preview">
          <template v-for="group in effects" :key="group.title">
            <div v-if="group.items.length" class="impact">
              <strong>{{ group.title }}</strong>
              <button v-for="row in group.items" :key="row.id" @click="w.select({kind:'R', id:row.id})">
                {{ row.id }}　{{ expression(row, group.rows) }}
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
      <p v-else-if="w.preview && !w.preview.cascaded.length && !w.preview.review.length">不影响其他关系</p>
      <button class="push" title="Esc" @click="w.cancel">取消</button>
      <button class="primary" title="Enter"
              :disabled="w.locked || w.checking || !w.preview || !!w.diagnostics.length"
              @click="w.apply"><Check />确认{{ verbs[w.edit.action] }}</button>
    </footer>
  </section>
</template>

<style scoped>
.relation-editor { min-height: 0; flex: none; border-color: #84bbb4; max-height: 46%; container-type: inline-size }
header, footer { flex: none; padding: 7px 12px; gap: 8px }
header { background: var(--soft); color: var(--teal); flex-wrap: wrap }
h2 { font-size: 14px }
header strong { overflow-wrap: anywhere; font: 600 15px/1.45 Consolas, monospace; max-height: 44px; overflow: auto }
.editor-body { padding-inline: 12px; overflow: auto; scrollbar-width: thin }
.kinds { gap: 4px; flex-wrap: wrap; margin-block: 7px }
.kinds button { padding: 0 10px; min-height: 30px; border-color: var(--line) }
.kinds button.push { color: var(--teal); border-color: transparent; font-size: 13px; padding: 0 4px }
.meaning { flex: 1; margin-inline: 5px; color: var(--gray); font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
.kinds [aria-pressed=true] { background: var(--soft); border-color: var(--teal); color: var(--teal) }
.arguments { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(232px,100%),1fr)); gap: 6px }
.argument { position: relative }
.slot { width: 100%; padding: 5px 8px; padding-right: 26px; gap: 6px; justify-content: start; border-color: var(--line); font-size: 13px }
.slot span:first-child { color: var(--gray) }
.slot b { color: var(--teal) }
.slot[aria-pressed=true] { background: var(--soft); border-color: var(--teal) }
.description { min-width: 0; text-overflow: ellipsis; overflow: hidden }
.icon { position: absolute; right: 1px; color: var(--gray); width: 25px }
.icon svg { width: 15px }
footer { font-size: 13px; color: var(--gray); gap: 4px }
footer .primary { min-height: 32px }
.problem, .impact { margin-top: 5px; color: #983624; font-size: 13px }
.problem button { display: inline-flex; text-decoration: underline }
.impact { display: flex; align-items: center; flex-wrap: wrap; gap: 0 8px }
.impact button { text-align: left; overflow-wrap: anywhere; white-space: normal; padding: 0 4px; min-height: 26px }
.formula { display: flex; align-items: baseline; gap: 10px; overflow-wrap: anywhere; font: 15px/1.55 Consolas, monospace }
.formula b { flex: none; color: var(--ink) }
.danger { background: #a33222; border-color: #a33222 }
.danger:enabled:hover { background: #892719 }
@container (max-width: 475px) {
  .meaning { display: none }
  .arguments { grid-template-columns: 1fr }
  .kinds button { padding-inline: 6px; font-size: 13px }
  .pending { font-size: 11px }
}
</style>
