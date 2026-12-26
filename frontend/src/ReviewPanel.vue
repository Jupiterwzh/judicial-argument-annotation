<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Check, ChevronDown, CircleCheck, FileSearch, ListChecks, Split } from '@lucide/vue'
import type { Segment, Span, Workbench } from './core'
import { affects, originalRows, sameItem, type Group, type Proposal } from './core/adjudication'
import { inside } from './core/annotations'
import GroupProposals from './GroupProposals.vue'
import ToolButton from './ToolButton.vue'
import { useLabelStyles } from './labelStyle'

const { w, locked, disabled } = defineProps<{ w: Workbench; locked: boolean; disabled: boolean }>()
const emit = defineEmits<{
  compare: [span?: Span]
  locate: [id: string]
  preview: [proposal?: Proposal, pin?: boolean]
}>()
const tab = ref<'groups' | 'results' | 'sources'>(w.submitted ? 'results' : 'groups')
const list = ref<HTMLElement>()
const expanded = ref(new Set<string>())
const decisions = computed(() => new Map(w.decisions.map((d) => [d.id, d])))
const styles = useLabelStyles(w)
const labels = computed(() => new Map(w.labels.map((entry) => [entry.code, entry.name])))
const submissions = computed(() => w.doc!.comparison!.submissions)
const sources = computed(() => submissions.value.map((entry) => entry.source))
const rows = computed(() => originalRows(submissions.value))

const groups = computed(() =>
  w.groups.map((group, index) => {
    const { candidates } = group
    const decision = decisions.value.get(group.id)
    const retained = w.choice(candidates.map(({ item }) => item)).retained
    const modified = w.items.filter(
      (item) => affects(group, item) && !candidates.some((c) => sameItem(c.item, item)),
    )
    const first = candidates[0].item
    const boundsDiffer = candidates.some(
      ({ item }) => item.start !== first.start || item.end !== first.end,
    )
    const labelsDiffer = candidates.some(({ item }) => item.labels.at(-1) !== first.labels.at(-1))
    const difference =
      candidates.length === 1
        ? '部分提交'
        : boundsDiffer
          ? labelsDiffer
            ? '范围和标签不同'
            : '范围不同'
          : '标签不同'
    return {
      group,
      index,
      decision,
      count: retained.length + modified.length,
      modified,
      difference,
    }
  }),
)

function switchTab(value: typeof tab.value) {
  tab.value = value
  emit('compare')
  if (value !== 'results') w.select(null)
}

function pending() {
  switchTab('groups')
  nextTick(() =>
    list.value
      ?.querySelector<HTMLElement>('article:not(.confirmed)')
      ?.scrollIntoView({ block: 'nearest' }),
  )
}

function locateGroup(id: string) {
  switchTab('groups')
  nextTick(() =>
    list.value?.querySelector<HTMLElement>(`[data-group="${CSS.escape(id)}"] .excerpt`)?.focus(),
  )
}

watch(
  () => w.review?.confirmed ?? [],
  (confirmed, previous) => {
    const changed = [...new Set([...confirmed, ...previous])].filter(
      (id) => confirmed.includes(id) !== previous.includes(id),
    )
    if (!changed.length) return
    for (const id of changed) expanded.value.delete(id)
    emit('compare')
  },
)

function inspect(id: string) {
  if (expanded.value.has(id)) expanded.value.delete(id)
  else expanded.value.add(id)
  emit('compare')
}

function decide(id: string, confirm: boolean) {
  if (!w.decide(id, confirm)) return
  nextTick(() => {
    const article = list.value?.querySelector<HTMLElement>(`[data-group="${CSS.escape(id)}"]`)
    const control = article?.querySelector<HTMLElement>(confirm ? '.summary' : '.excerpt')
    control?.focus({ preventScroll: true })
    control?.scrollIntoView({ block: 'nearest' })
  })
}

defineExpose({ results: () => switchTab('results'), pending, locateGroup })

function adopt(group: Group, plan: Proposal) {
  if (
    w.choose(
      group.id,
      plan.items.map((item) => item.id),
    )
  )
    emit('compare', plan.span)
}

function toggle(id: string, item: Segment) {
  if (w.choose(id, [item.id])) emit('compare', item)
}

function tag(item: Segment) {
  const code = item.labels.at(-1)!
  return code + ' ' + labels.value.get(code)
}

function discard(event: MouseEvent, group: Group) {
  if (!w.choose(group.id, [])) return
  emit('compare', group.candidates[0].item)
  const confirm = (event.currentTarget as HTMLElement).nextElementSibling as HTMLElement
  nextTick(() => confirm.focus())
}
</script>

<template>
  <section class="panel review" aria-label="命题裁定">
    <header class="row tabs">
      <button
        aria-label="分歧比对"
        :aria-pressed="tab === 'groups'"
        :disabled="disabled"
        @click="switchTab('groups')"
        ><Split />分歧比对<span v-if="w.pending.length" class="pending">{{
          w.pending.length
        }}</span></button
      >
      <button
        aria-label="裁定结果"
        :aria-pressed="tab === 'results'"
        :disabled="disabled"
        @click="switchTab('results')"
        ><ListChecks />裁定结果<span class="count">{{ w.items.length }}</span></button
      >
      <button :aria-pressed="tab === 'sources'" :disabled="disabled" @click="switchTab('sources')"
        ><FileSearch />原始提交</button
      >
      <span v-if="tab === 'groups'" class="push status"
        >已确认 {{ w.decisions.length }} / {{ w.groups.length }}</span
      >
      <span v-else-if="tab === 'sources'" class="push status"
        >{{ submissions.length }} 份有效提交 · 只读</span
      >
    </header>
    <div v-show="tab === 'results'" class="results"><slot /></div>
    <template v-if="tab !== 'results'">
      <div v-if="tab === 'sources'" class="entries originals">
        <table>
          <thead
            ><tr>
              <th>原始标注</th>
              <th v-for="submission in submissions" :key="submission.source">
                <button :disabled="disabled" @click="emit('compare', submission.range)"
                  >{{ submission.source }}<small>查看范围</small></button
                >
              </th>
            </tr></thead
          >
          <tbody>
            <tr
              v-for="{ item, sources } in rows"
              :key="item.start + '-' + item.end + '-' + item.labels.at(-1)"
            >
              <td
                ><button class="excerpt" :disabled="disabled" @click="emit('compare', item)">
                  <span class="tag" :style="styles.get(item.labels.at(-1)!)">{{
                    tag(item)
                  }}</span>{{ item.text }}
                </button></td
              >
              <td v-for="{ source } in submissions" :key="source">
                <Check v-if="sources.includes(source)" aria-label="已标注" /><span v-else>—</span>
              </td>
            </tr>
          </tbody>
        </table>
        <p v-if="!rows.length">暂无原始标注。</p>
      </div>
      <div v-else ref="list" class="entries comparisons">
        <div class="empty" v-if="!groups.length">
          <strong>各份提交的标注一致</strong>
          <button class="outline" :disabled="disabled" @click="switchTab('results')"
            >查看裁定结果</button
          >
        </div>
        <article
          v-for="{ group, index, decision, count, modified, difference } in groups"
          :key="group.id"
          :data-group="group.id"
          :class="{ confirmed: decision, open: expanded.has(group.id) }"
        >
          <header v-if="decision">
            <button
              class="summary"
              :aria-expanded="expanded.has(group.id)"
              :disabled="disabled"
              @click="inspect(group.id)"
            >
              <CircleCheck /><strong>第 {{ index + 1 }} 组</strong>
              <span class="quote" :title="decision.text">{{ decision.text }}</span>
              <span class="push">{{ decision.summary }}</span>
              <ChevronDown />
            </button>
          </header>
          <header v-else class="row">
            <strong>第 {{ index + 1 }} 组</strong>
            <span>{{ difference }}</span>
            <span v-if="group.candidates.length === 1"
              >{{ group.candidates[0].sources.length }} / {{ submissions.length }} 份</span
            >
            <span class="pending push">待处理</span>
          </header>
          <template v-if="!decision || expanded.has(group.id)">
            <div v-if="decision" class="row original-title"
              ><strong>原始方案</strong>{{ difference }}
              <span v-if="group.candidates.length === 1"
                >{{ group.candidates[0].sources.length }} / {{ submissions.length }} 份</span
              ></div
            >
            <GroupProposals
              :confirmed="!!decision"
              :group="group"
              :sources="sources"
              :choice="w.choice"
              :locked="locked"
              :disabled="disabled"
              @adopt="adopt(group, $event)"
              @preview="(plan, pin) => emit('preview', plan, pin)"
              @locate="emit('compare', $event)"
              v-slot="{ item, state }"
            >
              <div
                class="choice"
                :class="{ kept: state.selected, unavailable: !decision && state.reason }"
              >
                <button class="excerpt" :disabled="disabled" @click="emit('compare', item)">
                  <span class="tag" :style="styles.get(item.labels.at(-1)!)">{{ tag(item) }}</span>
                  <span v-if="!inside(item, w.range)" class="pending">超出裁判理由范围</span>
                  {{ item.text }}
                </button>
                <span v-if="decision" class="verdict">{{
                  state.selected ? '已保留' : '未保留'
                }}</span>
                <ToolButton
                  v-else
                  :aria-pressed="state.selected"
                  :hint="state.selected ? '从裁定结果中移除此条' : '将此条加入裁定结果'"
                  :disabled-reason="state.reason"
                  :aria-description="state.reason || undefined"
                  :explain-on-click="!!state.reason"
                  :disabled="locked"
                  @click="toggle(group.id, item)"
                >
                  <Check v-if="state.selected" />{{ state.selected ? '移除' : '保留' }}
                </ToolButton>
              </div>
            </GroupProposals>
            <div v-if="decision" class="verdict-detail">
              <div class="row">
                <strong>当前裁定</strong>
                <span>{{ decision.summary }}</span>
                <button
                  v-if="!w.submitted"
                  class="outline push"
                  :disabled="locked"
                  @click="decide(group.id, false)"
                  >改判</button
                >
              </div>
              <button
                v-for="item in decision.kept"
                :key="item.id"
                class="excerpt"
                :disabled="disabled"
                @click="emit('compare', item)"
              >
                <span class="tag" :style="styles.get(item.label)">{{
                  item.label ? tag(item) : '待补全'
                }}</span>
                {{ item.text }}
              </button>
              <button
                v-if="!decision.kept.length"
                class="excerpt"
                :disabled="disabled"
                @click="emit('compare', decision.span)"
                >{{ decision.text }}</button
              >
            </div>
            <template v-else>
              <p v-if="modified.length" class="modified-note"
                >本组保留了裁定增改，可直接确认。确认全部分歧后可在「裁定结果」修改。</p
              >
              <button
                v-for="item in modified"
                :key="item.id"
                class="excerpt"
                :disabled="disabled"
                @click="emit('locate', item.id)"
                >裁定增改 · {{ item.label }} {{ item.text }}</button
              >
              <footer class="row">
                <span>{{
                  count
                    ? '保留 ' + count + ' 条'
                    : w.discarding.includes(group.id)
                      ? '拟舍弃，待确认'
                      : '请选择方案'
                }}</span>
                <button
                  v-if="!modified.length || count > modified.length"
                  class="push"
                  :disabled="locked || w.discarding.includes(group.id)"
                  @click="discard($event, group)"
                  >{{
                    modified.length
                      ? '舍弃原标注'
                      : group.candidates.length === 1
                        ? '舍弃'
                        : '舍弃本组'
                  }}</button
                >
                <button
                  class="primary"
                  :class="{ push: modified.length && count === modified.length }"
                  :disabled="locked || (!count && !w.discarding.includes(group.id))"
                  @click="decide(group.id, true)"
                  >确认本组</button
                >
              </footer>
            </template>
          </template>
        </article>
      </div>
    </template>
  </section>
</template>

<style scoped>
.review {
  container-type: inline-size;
  min-height: 0;
  --inset: clamp(8px, 3cqi, 18px);
}
.comparisons {
  overflow-anchor: none;
}
.comparisons article.confirmed {
  padding: 0;
  background: #f7fbfa;
}
.comparisons article.confirmed.open {
  padding: 0 12px 12px;
  background: white;
}
.summary {
  width: 100%;
  padding: 10px 12px;
  justify-content: flex-start;
  gap: 8px;
  color: var(--teal);
  text-align: left;
}
.open .summary {
  padding-inline: 0;
}
.summary[aria-expanded='true'] svg:last-child {
  transform: rotate(180deg);
}
.quote {
  font-weight: 400;
  color: var(--gray);
  overflow: hidden;
  text-overflow: ellipsis;
}
.original-title {
  margin-top: 6px;
}
.modified-note {
  margin: 10px 0 4px;
  color: var(--teal);
}
.verdict-detail {
  padding: 8px;
  margin-top: 10px;
  border-radius: 6px;
  color: var(--teal);
  background: var(--soft);
}
.verdict-detail .row {
  flex-wrap: wrap;
  gap: 6px;
}
.verdict-detail .excerpt {
  margin-top: 4px;
}
.results {
  flex: 1;
  min-height: 0;
  display: flex;
}
.results :deep(.annotations) {
  flex: 1;
  border: none;
  border-radius: 0;
  min-width: 0;
}
.tabs {
  gap: 6px;
  flex-wrap: wrap;
  padding: 0 var(--inset);
  border-bottom: 1px solid var(--line);
  min-height: 58px;
}
.tabs button {
  align-self: stretch;
  border-radius: 0;
  font-weight: 600;
  color: var(--gray);
  padding: 0 6px;
}
.tabs [aria-pressed='true'] {
  color: var(--teal);
  box-shadow: inset 0 -3px var(--teal);
}
.status {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  font-size: 13px;
  color: var(--gray);
}
.entries {
  padding: 4px var(--inset) 16px;
}
.comparisons article {
  padding: 12px;
  color: var(--gray);
  font-size: 13px;
  margin-bottom: 14px;
}
.comparisons article > header {
  gap: 8px;
  flex-wrap: wrap;
}
header strong {
  color: var(--ink);
  font-size: 15px;
}
.choice {
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 3px;
  border-radius: 5px;
}
.choice .excerpt {
  flex: 1;
}
.choice.kept {
  box-shadow: inset 0 0 0 1px #72b8ae;
  background: #f1faf8;
}
.choice.unavailable .excerpt {
  color: var(--gray);
}
.choice.unavailable .tag {
  filter: grayscale(1);
}
.choice.unavailable [aria-disabled='true'] {
  color: var(--gray);
  background: #e5eaf0;
}
.choice > :last-child {
  flex: none;
  color: var(--teal);
}
.choice [aria-pressed='false'] {
  background: var(--soft);
}
.excerpt {
  white-space: pre-wrap;
  text-align: left;
  font-size: 14px;
  width: 100%;
  margin: 0;
  padding: 4px;
  min-width: 0;
}
.excerpt .tag,
.excerpt .pending {
  display: inline-flex;
  margin-right: 6px;
  vertical-align: middle;
}
footer {
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 10px;
}
article .outline,
article .primary {
  padding: 0 10px;
  min-height: 32px;
}
table {
  border-collapse: collapse;
  width: 100%;
  text-align: center;
  color: var(--gray);
  font-size: 13px;
}
th {
  position: sticky;
  top: -4px;
  background: white;
}
th button {
  flex-direction: column;
  gap: 0;
  margin: auto;
  padding: 6px;
}
small,
td .lucide {
  color: var(--teal);
}
td {
  padding: 6px 0;
  border-top: 1px solid var(--line);
}
td:first-child {
  min-width: 120px;
}
@container (max-width:520px) {
  .tabs {
    gap: 2px;
    min-height: 44px;
  }
  .tabs button {
    font-size: 13px;
    gap: 4px;
    padding: 0 4px;
  }
  .tabs .lucide {
    display: none;
  }
  .status {
    font-size: 12px;
  }
}
@container (max-width:445px) {
  .comparisons article {
    padding: 8px;
  }
}
@media (max-width: 825px) {
  .review {
    flex: 5;
  }
  .tabs {
    min-height: 40px;
  }
}
</style>
