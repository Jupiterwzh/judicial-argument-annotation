<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Check, CircleCheck, FileSearch, ListChecks, Split } from '@lucide/vue'
import type { Segment, Span, Workbench } from './core'
import { affects, covers, sameItem, type Group } from './core/adjudication'
import { useLabelStyles } from './labelStyle'

const { w, locked, disabled } = defineProps<{ w: Workbench; locked: boolean; disabled: boolean }>()
const emit = defineEmits<{ compare: [span?: Span]; locate: [id: string] }>()
const tab = ref<'groups' | 'results' | 'sources'>(w.submitted ? 'results' : 'groups')
const list = ref<HTMLElement>()
const label = ref('')
const onlyPending = ref(false)
const styles = useLabelStyles(w)
const labels = computed(() => new Map(w.labels.map((entry) => [entry.code, entry.name])))
const submissions = computed(() => w.doc!.comparison!.submissions)
const rows = computed(() => {
  const items: { item: Segment; sources: string[] }[] = []
  for (const { source, items: entries } of submissions.value) {
    for (const item of entries) {
      const row = items.find((entry) => sameItem(entry.item, item))
      if (row) row.sources.push(source)
      else items.push({ item, sources: [source] })
    }
  }
  return items.sort((a, b) => a.item.start - b.item.start)
})

function matches(item: Segment) {
  return !label.value || item.labels.includes(label.value)
}

const groups = computed(() =>
  w.groups
    .map((group, index) => {
      const { id, candidates } = group
      const confirmed = w.review!.confirmed.includes(id)
      const selected = candidates
        .filter(({ item }) => w.items.some((other) => sameItem(item, other)))
        .map(({ item }) => item.id)
      const modified = w.items.filter(
        (item) => affects(group, item) && !candidates.some((c) => sameItem(c.item, item)),
      )
      const columns: { sources: string[]; items: Segment[] }[] = []
      for (const { sources, item } of candidates) {
        const column = columns.find((entry) => entry.sources.join() === sources.join())
        if (column) column.items.push(item)
        else columns.push({ sources, items: [item] })
      }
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
      return { group, index, confirmed, selected, modified, columns, difference }
    })
    .filter(
      ({ group, confirmed }) =>
        (!onlyPending.value || !confirmed) && group.candidates.some(({ item }) => matches(item)),
    ),
)

function switchTab(value: typeof tab.value) {
  tab.value = value
  emit('compare')
  if (value !== 'results') w.select(null)
}

function pending() {
  switchTab('groups')
  label.value = ''
  onlyPending.value = true
  nextTick(() => list.value?.scrollTo(0, 0))
}

function locateGroup(id: string) {
  switchTab('groups')
  label.value = ''
  nextTick(() =>
    list.value?.querySelector<HTMLElement>(`[data-group="${CSS.escape(id)}"] .excerpt`)?.focus(),
  )
}

defineExpose({ results: () => switchTab('results'), pending, locateGroup })

function adopt(group: Group, source: string) {
  const chosen = group.candidates.filter((entry) => entry.sources.includes(source))
  if (
    w.choose(
      group.id,
      chosen.map(({ item }) => item.id),
    )
  )
    emit('compare', chosen[0].item)
}

function toggle(id: string, item: Segment, selected: string[]) {
  const ids = selected.includes(item.id)
    ? selected.filter((key) => key !== item.id)
    : [...selected, item.id]
  if (w.choose(id, ids)) emit('compare', item)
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
    </header>
    <div v-show="tab === 'results'" class="results"><slot /></div>
    <template v-if="tab !== 'results'">
      <div class="row filters">
        <select v-model="label" aria-label="按标签筛选">
          <option value="">全部标签</option>
          <option v-for="entry in w.labels" :key="entry.code" :value="entry.code"
            >{{ entry.code }} {{ entry.name }}</option
          >
        </select>
        <template v-if="tab === 'groups'">
          <label class="full-toggle row"
            ><input type="checkbox" v-model="onlyPending" />仅未处理</label
          >
          <span class="push">已确认 {{ w.review!.confirmed.length }} / {{ w.groups.length }}</span>
        </template>
        <span v-else class="push">{{ submissions.length }} 份有效提交 · 只读</span>
      </div>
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
              v-for="{ item, sources } in rows.filter((row) => matches(row.item))"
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
        <p v-if="!rows.some((row) => matches(row.item))">没有此标签的标注。</p>
      </div>
      <div v-else ref="list" class="entries comparisons">
        <div class="empty" v-if="!groups.length">
          <strong>{{
            label ? '没有匹配的分歧' : w.groups.length ? '所有分歧均已确认' : '各份提交的标注一致'
          }}</strong>
          <button class="outline" v-if="label" @click="label = ''">清除筛选</button>
          <button class="outline" v-else :disabled="disabled" @click="switchTab('results')"
            >查看裁定结果</button
          >
        </div>
        <article
          v-for="{ group, index, confirmed, selected, modified, columns, difference } in groups"
          :key="group.id"
          :data-group="group.id"
        >
          <header class="row">
            <strong>第 {{ index + 1 }} 组</strong>
            <span>{{ difference }}</span>
            <span v-if="group.candidates.length === 1"
              >{{ group.candidates[0].sources.length }} / {{ submissions.length }} 份</span
            >
            <span v-if="confirmed" class="ready push"><CircleCheck />已确认</span>
            <span v-else class="pending push">待处理</span>
          </header>
          <div class="columns">
            <div v-for="{ sources, items } in columns" :key="sources.join()" class="proposal">
              <strong>{{ sources.join('、') }}</strong>
              <div
                v-for="item in items"
                :key="item.id"
                class="choice"
                :class="{ kept: selected.includes(item.id) }"
              >
                <button class="excerpt" :disabled="disabled" @click="emit('compare', item)">
                  <span class="tag" :style="styles.get(item.labels.at(-1)!)">{{ tag(item) }}</span>
                  <span v-if="!covers(w.ranges, item)" class="pending">越界或跨越间隙</span>
                  {{ item.text }}
                </button>
                <button
                  v-if="!confirmed"
                  :aria-pressed="selected.includes(item.id)"
                  :disabled="locked"
                  @click="toggle(group.id, item, selected)"
                >
                  <Check v-if="selected.includes(item.id)" />{{
                    selected.includes(item.id) ? '移除' : '保留'
                  }}
                </button>
                <span v-else :class="selected.includes(item.id) ? 'ready' : ''">{{
                  selected.includes(item.id) ? '已保留' : '已舍弃'
                }}</span>
              </div>
            </div>
          </div>
          <div class="row adopt" v-if="!confirmed && group.candidates.length > 1">
            <button
              v-for="source in new Set(group.candidates.flatMap((c) => c.sources))"
              :key="source"
              class="outline"
              :disabled="locked"
              @click="adopt(group, source)"
              >采纳{{ source }}</button
            >
          </div>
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
              selected.length + modified.length
                ? '保留 ' + (selected.length + modified.length) + ' 条'
                : confirmed
                  ? '已舍弃本组'
                  : w.discarding.includes(group.id)
                    ? '拟舍弃，待确认'
                    : '请选择方案'
            }}</span>
            <template v-if="!confirmed">
              <button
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
                :disabled="
                  locked ||
                  (!selected.length && !modified.length && !w.discarding.includes(group.id))
                "
                @click="w.decide(group.id, true)"
                >确认本组</button
              >
            </template>
            <button
              v-else-if="!w.submitted"
              class="outline push"
              :disabled="locked"
              @click="w.decide(group.id, false)"
              >改判</button
            >
          </footer>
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
.filters {
  padding: 10px var(--inset);
  font-size: 13px;
  color: var(--gray);
  background: #f7f9fb;
  flex-wrap: wrap;
}
select {
  font: inherit;
  color: var(--ink);
  max-width: 40%;
  height: 32px;
  border: 1px solid var(--line);
  border-radius: 5px;
  padding: 0 4px;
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
.columns {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(min(145px, 100%), 1fr);
  overflow: auto;
  gap: 10px;
  margin: 10px 0;
}
.proposal {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.choice {
  display: flex;
  flex-direction: column;
  flex: 1;
  align-items: flex-start;
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 6px;
}
.choice.kept {
  border-color: #72b8ae;
  background: #f1faf8;
}
.choice > :last-child {
  align-self: flex-end;
  margin-top: auto;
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
  display: flex;
  width: fit-content;
  margin-bottom: 6px;
}
.adopt,
footer {
  flex-wrap: wrap;
  gap: 6px;
}
footer {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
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
@container (max-width:445px) {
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
  .filters {
    gap: 6px;
    padding: 5px var(--inset);
    font-size: 12px;
  }
  .comparisons article {
    padding: 8px;
  }
  .columns {
    gap: 5px;
    grid-auto-columns: minmax(120px, 1fr);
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
