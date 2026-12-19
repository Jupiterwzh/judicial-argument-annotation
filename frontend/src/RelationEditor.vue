<script setup lang="ts">
import { computed } from 'vue'
import { ArrowDownUp, Check, Minus, Plus } from '@lucide/vue'
import { expression, type Ref } from './core/relations'
import type { RelationWorkbench } from './core/useRelations'

const { w } = defineProps<{ w: RelationWorkbench }>()
const verbs = { add: '新建', replace: '修改', delete: '删除' }
const partial = computed(() => w.edit!.partial)
const args = computed(() => partial.value.args)
const options = computed(() => args.value.map((arg, i) => {
  const slots = w.type!.slots
  const slot = slots[Math.min(i, slots.length - 1)]
  const local: Ref[] = []
  if (slot.proposition) {
    for (const p of w.propositions) {
      const label = w.labels.find(l => l.code === p.label)
      if (slot.individual === null || label?.individual === slot.individual) local.push({ kind: 'P', id: p.id })
    }
  }
  for (const row of w.table.rows) {
    if (slot.relations.includes(row.type) && row.id !== partial.value.id) local.push({ kind: 'R', id: row.id })
  }
  const choices = w.candidates[i] ?? local
  const invalid = arg && !choices.some(c => c.id === arg.id)
  return { name: slot.name, choices, invalid }
}))

function text(item: Ref) {
  if (item.kind === 'P') return w.propositions.find(p => p.id === item.id)?.text
  return expression(w.table.rows.find(r => r.id === item.id)!)
}

function choose(index: number, id: string) {
  const next = args.value.slice()
  next[index] = options.value[index].choices.find(c => c.id === id) ?? null
  w.setArgs(next)
}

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
  <section v-if="w.edit && w.type" class="relation-editor" aria-label="关系编辑">
    <header class="row">
      <h2>{{ verbs[w.edit.action] }} {{ partial.id }}</h2>
      <span class="pending push">未确认，不随草稿保存</span>
    </header>
    <div class="editor-body">
      <template v-if="w.edit.action !== 'delete'">
        <div class="row kinds" role="group" aria-label="关系类型">
          <button v-for="t in w.doc!.types" :key="t.code" :aria-pressed="w.type.code === t.code"
                  :disabled="w.locked" :title="t.description" @click="w.changeType(t.code)">
            {{ t.name }}
          </button>
        </div>
        <p>{{ w.type.description }}</p>
        <div v-for="({ name, choices, invalid }, i) in options" :key="i" class="argument row">
          <label>
            <span>{{ name }}{{ w.type.ordered ? '' : i + 1 }}</span>
            <select :aria-label="'参数 ' + (i + 1)" :value="args[i]?.id ?? ''" :disabled="w.locked"
                    :aria-invalid="!!invalid" @change="choose(i, ($event.target as HTMLSelectElement).value)">
              <option value="">选择{{ name }}</option>
              <option v-if="invalid" :value="args[i]!.id" disabled>{{ args[i]!.id }} · 请重选</option>
              <option v-for="item in choices" :key="item.id" :value="item.id">
                {{ item.id }}　{{ text(item) }}
              </option>
            </select>
          </label>
          <button v-if="args.length > w.type.min" class="icon" :aria-label="'移除参数 ' + (i + 1)"
                  :disabled="w.locked" @click="w.setArgs(args.filter((_, j) => j !== i))"><Minus /></button>
        </div>
        <div class="row tools">
          <button v-if="w.type.ordered && args.length > 1" :disabled="w.locked"
                  @click="w.setArgs([...args].reverse())"><ArrowDownUp />调换方向</button>
          <button v-if="w.type.max === null || args.length < w.type.max" :disabled="w.locked"
                  @click="w.setArgs([...args, null])"><Plus />添加成员</button>
        </div>
      </template>
      <div class="summary">
        <span>{{ verbs[w.edit.action] }} {{ partial.id }}</span>
        <strong>{{ expression(partial, w.table.rows) }}</strong>
      </div>
      <div aria-live="polite">
        <p v-if="w.checking">正在校验…</p>
        <p v-else-if="w.operation === 'draft'">保存后将重新校验。</p>
        <template v-else-if="w.diagnostics.length">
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
          <p v-if="!w.preview.cascaded.length && !w.preview.review.length">不影响其他关系</p>
        </template>
      </div>
    </div>
    <footer class="row">
      <button @click="w.cancel">取消</button>
      <button class="primary" :class="{ danger: w.edit.action === 'delete' }"
              :disabled="w.locked || w.checking || !w.preview || !!w.diagnostics.length"
              @click="w.apply"><Check />确认{{ verbs[w.edit.action] }}</button>
    </footer>
  </section>
</template>

<style scoped>
.relation-editor { display: flex; flex-direction: column; border-top: 1px solid var(--line); max-height: 78%; min-height: 0 }
header, footer { flex: none; padding: 10px 14px }
footer { justify-content: flex-end; border-top: 1px solid var(--line) }
.editor-body { padding: 0 14px 8px; overflow: auto; scrollbar-width: thin }
.kinds, .argument { gap: 4px }
.kinds { flex-wrap: wrap }
.kinds button { flex: 1; padding: 0 5px; border-color: var(--line) }
.kinds [aria-pressed=true] { background: var(--soft); border-color: var(--teal); color: var(--teal) }
.argument { margin-top: 8px }
label { display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0 }
label span { min-width: 4em; font-size: 13px }
select { font: inherit; color: inherit; min-width: 0; flex: 1; border: 1px solid #cfd9e1; border-radius: 5px; padding: 6px 3px; text-overflow: ellipsis; background: white }
select[aria-invalid=true] { color: #982e23; border-color: #cf8174 }
.tools { justify-content: end; color: var(--teal); font-size: 13px }
.tools button { padding-inline: 4px }
.summary { display: flex; gap: 10px; align-items: baseline; background: var(--soft); padding: 7px 10px; border-radius: 6px; color: var(--teal) }
.summary span { flex: none; font-size: 13px }
.summary strong { overflow-wrap: anywhere; font-family: Consolas, monospace }
p { color: var(--gray); font-size: 13px; margin-top: 6px }
.problem, .impact { margin-top: 6px; color: #983624; font-size: 13px }
.problem button { display: inline-flex; text-decoration: underline }
.impact button { text-align: left; overflow-wrap: anywhere; white-space: normal }
.danger { background: #a33222; border-color: #a33222 }
.danger:enabled:hover { background: #892719 }
</style>
