<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { Check, ChevronDown, CircleCheck, FileSearch, ListChecks, Split } from '@lucide/vue'
import type { GroupDecision, Segment, Span, Workbench } from './core'
import { affectedGroups, originalKey, originalRows, type GroupView } from './core/adjudication'
import Modal from './Modal.vue'
import ToolButton from './ToolButton.vue'
import { useLabelStyles } from './labelStyle'

const { w, locked, disabled } = defineProps<{ w: Workbench; locked: boolean; disabled: boolean }>()
const emit = defineEmits<{
  compare: [span?: Span, temporary?: boolean]
  locate: [id: string]
  preview: [items?: Segment[], pin?: boolean]
}>()
const tab = ref<'groups' | 'results' | 'sources'>(w.submitted ? 'results' : 'groups')
const list = ref<HTMLElement>()
const expanded = ref(new Set<string>())
type PreviewTarget = Segment | GroupView['sources'][number]
const hovered = shallowRef<PreviewTarget>()
const highlighted = computed(() =>
  hovered.value && 'entries' in hovered.value
    ? hovered.value.entries.map(({ item }) => item.id)
    : [],
)
const resetting = ref<string>()
const conflict = computed(() => w.groups.find((group) => group.id === resetting.value))
const affected = computed(() =>
  conflict.value
    ? affectedGroups(conflict.value, w.groups).map((group) => w.groups.indexOf(group) + 1)
    : [],
)
const styles = useLabelStyles(w)
const labels = computed(() => new Map(w.labels.map((entry) => [entry.code, entry.name])))
const submissions = computed(() => w.doc!.comparison!.submissions)
const rows = computed(() => originalRows(submissions.value))

function switchTab(value: typeof tab.value) {
  hovered.value = undefined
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
  if (disabled) return
  switchTab('groups')
  if (w.review?.confirmed.includes(id)) expanded.value.add(id)
  nextTick(() => {
    const article = list.value?.querySelector<HTMLElement>(
      `article[data-group="${CSS.escape(id)}"]`,
    )
    if (!article) return
    article.querySelector<HTMLElement>('.summary, .excerpt')?.focus({ preventScroll: true })
    article.scrollIntoView({ block: 'start' })
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      article.animate([{ borderColor: 'var(--teal)', backgroundColor: '#e0f5f1' }, {}], 900)
  })
}

watch(
  () => w.review?.confirmed ?? [],
  (confirmed, previous) => {
    const changed = [...new Set([...confirmed, ...previous])].filter(
      (id) => confirmed.includes(id) !== previous.includes(id),
    )
    if (!changed.length) return
    hovered.value = undefined
    for (const id of changed) expanded.value.delete(id)
    emit('compare')
  },
)

function inspect({ id, confirmed, span }: GroupView) {
  hovered.value = undefined
  if (confirmed) {
    if (expanded.value.has(id)) expanded.value.delete(id)
    else expanded.value.add(id)
  }
  emit('compare', span, true)
}

function reopen(group: GroupView) {
  if (group.modified.length) resetting.value = group.id
  else decide(group.id, 'reopen')
}

function decide(id: string, decision: GroupDecision) {
  if (!w.decide(id, decision)) return
  resetting.value = undefined
  nextTick(() => {
    const article = list.value?.querySelector<HTMLElement>(`[data-group="${CSS.escape(id)}"]`)
    const control = article?.querySelector<HTMLElement>(
      decision === 'reopen' || decision === 'reset' ? '.excerpt' : '.summary',
    )
    control?.focus({ preventScroll: true })
    control?.scrollIntoView({ block: 'nearest' })
  })
}

defineExpose({ tab, results: () => switchTab('results'), pending, locateGroup })

// 键盘定位引起的滚动也会触发 pointerenter，只有移动鼠标才切换预览。
function hover(event: PointerEvent, target?: PreviewTarget) {
  if (disabled || event.pointerType !== 'mouse' || hovered.value === target) return
  hovered.value = target
  emit(
    'preview',
    target && ('entries' in target ? target.entries.map(({ item }) => item) : [target]),
  )
}

function toggle(id: string, item: Segment) {
  if (w.choose(id, item.id)) emit('compare', item)
}

function tag(item: Segment) {
  const code = item.labels.at(-1)!
  return code + ' ' + labels.value.get(code)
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
        >已确认 {{ w.review!.confirmed.length }} / {{ w.groups.length }}</span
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
            <tr v-for="{ item, sources } in rows" :key="originalKey(item)">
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
        <div class="empty" v-if="!w.groups.length">
          <strong>各份提交的标注一致</strong>
          <button class="outline" :disabled="disabled" @click="switchTab('results')"
            >查看裁定结果</button
          >
        </div>
        <article
          v-for="(group, index) in w.groups"
          :key="group.id"
          :data-group="group.id"
          :class="{ confirmed: group.confirmed, open: expanded.has(group.id) }"
        >
          <header v-if="group.confirmed">
            <button
              class="summary"
              :aria-expanded="expanded.has(group.id)"
              :disabled="disabled"
              @click="inspect(group)"
            >
              <CircleCheck /><strong>第 {{ index + 1 }} 组</strong>
              <span class="quote" :title="group.text">{{ group.text }}</span>
              <span class="push">{{ group.summary }}</span>
              <ChevronDown />
            </button>
          </header>
          <header v-else>
            <button
              class="group-title"
              title="定位本组原文"
              :disabled="disabled"
              @click="inspect(group)"
            >
              <strong>第 {{ index + 1 }} 组</strong>
              <span>{{ group.difference }}</span>
              <span class="pending push">待处理</span>
            </button>
          </header>
          <template v-if="!group.confirmed || expanded.has(group.id)">
            <div v-if="group.confirmed" class="row original-title">
              <strong>原始条目</strong>{{ group.difference }}
            </div>
            <div class="source-controls row" role="group" aria-label="本组来源">
              <ToolButton
                v-for="source in group.sources"
                :key="source.name"
                prefer-above
                :aria-pressed="source.partial ? 'mixed' : source.selected"
                :hint="
                  source.selected
                    ? '移除该标注者在本组的全部条目，包括多人标注的条目'
                    : '补齐该标注者在本组的全部条目'
                "
                :disabled="locked || group.confirmed"
                :disabled-reason="group.confirmed ? '本组已确认，仅可预览' : source.reason"
                :aria-description="group.confirmed ? undefined : source.reason"
                :explain-on-click="!!source.reason"
                @pointermove="hover($event, source)"
                @pointerleave="hover($event)"
                @click="w.choose(group.id, { source: source.name })"
                >{{ source.name }}</ToolButton
              >
            </div>
            <div
              v-for="{ item, sources, selected, outside, reason } in group.candidates"
              :key="item.id"
              class="choice"
              :class="{
                kept: selected,
                unavailable: !group.confirmed && reason,
                highlighted: highlighted.includes(item.id),
              }"
              @pointermove="hover($event, item)"
              @pointerleave="hover($event)"
              @click.self="!disabled && emit('preview', [item], true)"
            >
              <button class="excerpt" :disabled="disabled" @click="emit('preview', [item], true)">
                <span class="tag" :style="styles.get(item.labels.at(-1)!)">{{ tag(item) }}</span>
                <span v-if="outside" class="pending">超出裁判理由范围</span>
                {{ item.text }}
                <span class="sources"
                  ><span>{{ sources.length }}/{{ group.total }} 人</span
                  >{{ sources.join('、') }}</span
                >
              </button>
              <span v-if="group.confirmed" class="verdict">{{
                selected ? '已保留' : '未保留'
              }}</span>
              <ToolButton
                v-else
                :aria-pressed="selected"
                :hint="selected ? '从裁定结果中移除此条' : '将此条加入裁定结果'"
                :disabled-reason="reason"
                :aria-description="reason || undefined"
                :explain-on-click="!!reason"
                :disabled="locked"
                @click="toggle(group.id, item)"
              >
                <Check v-if="selected" />{{ selected ? '移除' : '保留' }}
              </ToolButton>
            </div>
            <div v-if="group.confirmed" class="verdict-detail">
              <div class="row">
                <strong>当前裁定</strong>
                <span>{{ group.summary }}</span>
                <button
                  v-if="!w.submitted"
                  class="outline push"
                  :disabled="locked"
                  @click="reopen(group)"
                  >改判</button
                >
              </div>
              <button
                v-for="item in group.modified"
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
            </div>
            <template v-else>
              <div v-if="group.modified.length" class="row modified-note">
                本组仍有自定义内容，可保留或改判。
                <button class="outline" :disabled="locked" @click="reopen(group)">改判</button>
              </div>
              <button
                v-for="item in group.modified"
                :key="item.id"
                class="excerpt"
                :disabled="disabled"
                @click="emit('locate', item.id)"
                >裁定增改 · {{ item.label }} {{ item.text }}</button
              >
              <footer class="row">
                <span>{{
                  group.kept.length ? '保留 ' + group.kept.length + ' 条' : '请选择条目'
                }}</span>
                <button class="push" :disabled="locked" @click="decide(group.id, 'discard')"
                  >全部舍弃</button
                >
                <button
                  class="primary"
                  :disabled="locked || !group.canConfirm"
                  @click="decide(group.id, 'confirm')"
                  >确认本组</button
                >
              </footer>
            </template>
          </template>
        </article>
      </div>
    </template>
    <Modal v-if="conflict" title="确认改判" @close="resetting = undefined" @keydown.stop>
      <p>当前冲突的自定义内容会被撤销，本组将清空选择，回到初始状态。是否继续？</p>
      <ul>
        <li v-for="item in conflict.modified" :key="item.id">
          <span class="tag" :style="styles.get(item.label)">{{
            item.label ? tag(item) : '待补全'
          }}</span>
          {{ item.text }}
        </li>
      </ul>
      <p v-if="affected.length"
        >跨组片段将整条撤销，第 {{ affected.join('、') }} 组也需要重新确认。</p
      >
      <template #actions>
        <button @click="resetting = undefined">取消</button>
        <button class="primary" :disabled="locked" @click="decide(conflict.id, 'reset')"
          >继续改判</button
        >
      </template>
    </Modal>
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
.group-title,
.summary {
  width: 100%;
  justify-content: flex-start;
  gap: 8px;
  text-align: left;
}
.group-title {
  padding: 0;
  min-height: 24px;
  flex-wrap: wrap;
}
.summary {
  padding: 10px 12px;
  color: var(--teal);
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
header strong {
  color: var(--ink);
  font-size: 15px;
}
.source-controls {
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}
.source-controls button {
  min-height: 28px;
  max-width: 100%;
  padding: 2px 11px;
  border: 1px solid var(--line);
  border-radius: 16px;
  white-space: normal;
  overflow-wrap: anywhere;
  color: var(--ink);
}
.source-controls [aria-pressed='mixed'] {
  border-color: var(--teal);
  border-style: dashed;
  background: var(--soft);
  color: var(--teal);
}
.source-controls [aria-pressed='true'] {
  background: var(--teal);
  color: white;
  border-color: var(--teal);
}
.source-controls button:hover {
  border-color: var(--teal);
}
.confirmed .source-controls button {
  opacity: 1;
  cursor: default;
}
.choice {
  display: flex;
  align-items: center;
  margin-top: 8px;
  gap: 6px;
  padding: 4px 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
}
.choice .excerpt {
  flex: 1;
  color: var(--ink);
  overflow-wrap: anywhere;
}
.sources {
  display: flex;
  gap: 10px;
  margin-top: 4px;
  font-size: 13px;
  color: var(--gray);
}
.sources > span {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.choice.kept {
  border-color: #72b8ae;
  background: #f1faf8;
}
.choice:hover,
.choice:focus-within {
  border-color: var(--teal);
}
.choice.unavailable {
  background: #f7f9fb;
}
.choice.highlighted {
  border-color: var(--teal);
  box-shadow: inset 3px 0 var(--teal);
}
.choice.unavailable .excerpt,
.choice .verdict {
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
}
.choice.kept .verdict,
.choice [aria-pressed] {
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
