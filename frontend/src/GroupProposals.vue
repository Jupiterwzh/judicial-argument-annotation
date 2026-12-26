<script setup lang="ts">
import { computed, ref } from 'vue'
import { proposals, sharedItems, type Group, type Proposal } from './core/adjudication'
import type { Segment } from './core'

const { group, sources, locked, disabled, confirmed } = defineProps<{
  group: Group
  sources: string[]
  locked: boolean
  disabled: boolean
  confirmed: boolean
}>()
const emit = defineEmits<{
  adopt: [proposal: Proposal]
  preview: [proposal?: Proposal, pin?: boolean]
  locate: [item: Segment]
}>()
const checked = ref<string[]>([])
const comparing = computed(() => checked.value.length === 2)
const plans = computed(() => proposals(group, sources))
const visible = computed(() =>
  plans.value.filter((plan) => !comparing.value || checked.value.includes(plan.name)),
)
const shared = computed(() => sharedItems(visible.value))
const sharedNumbers = computed(() => new Map(shared.value.map(({ item }, i) => [item.id, i + 1])))

function hover(event: PointerEvent, plan?: Proposal) {
  if (!disabled && event.pointerType === 'mouse') emit('preview', plan)
}

function endComparison() {
  checked.value = []
  emit('preview', undefined, true)
}
</script>

<template>
  <div v-if="checked.length" class="row comparison">
    <span>{{ comparing ? '正在并排对照' : '再选一种方案即可并排对照' }}</span>
    <button class="push" @click="endComparison">{{ comparing ? '结束对照' : '取消对照' }}</button>
  </div>
  <div v-for="({ item, names }, i) in shared" :key="item.id" class="shared">
    <strong>共享条目 {{ i + 1 }}</strong> · 方案 {{ names.join('、') }}
    <slot :item="item" />
  </div>
  <div class="plans" :class="{ comparing }">
    <section
      v-for="plan in visible"
      :key="plan.name"
      class="proposal"
      :aria-label="'方案 ' + plan.name"
      @pointerenter="hover($event, plan)"
      @pointerleave="hover($event)"
      @click.self="!disabled && emit('preview', plan, true)"
    >
      <header class="row" @click.self="!disabled && emit('preview', plan, true)">
        <button
          class="name"
          :disabled="disabled"
          title="在原文中查看此方案"
          @click="emit('preview', plan, true)"
          >方案 {{ plan.name }}</button
        >
        <span class="votes" @click="!disabled && emit('preview', plan, true)"
          >{{ plan.sources.length }}/{{ sources.length }} 人</span
        >
        <span class="sources" @click="!disabled && emit('preview', plan, true)">{{
          plan.sources.join('、')
        }}</span>
        <label class="row full-toggle" v-if="plans.length > 1">
          <input
            type="checkbox"
            :aria-label="'对照方案 ' + plan.name"
            :value="plan.name"
            v-model="checked"
            :disabled="disabled"
          />
          对照
        </label>
        <button
          v-if="!confirmed && group.candidates.length > 1 && plan.items.length"
          class="outline adopt"
          :aria-label="'采纳' + plan.sources.join('、')"
          :disabled="locked"
          @click="emit('adopt', plan)"
          >采纳</button
        >
      </header>
      <div v-if="!plan.items.length" class="missing">本组未标注</div>
      <template v-for="item in plan.items" :key="item.id">
        <button
          v-if="sharedNumbers.has(item.id)"
          class="reference"
          :disabled="disabled"
          @click="emit('locate', item)"
          >含共享条目 {{ sharedNumbers.get(item.id) }}</button
        >
        <slot v-else :item="item" />
      </template>
    </section>
  </div>
</template>

<style scoped>
.plans {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  margin-top: 8px;
  gap: 10px;
}
.plans.comparing {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.proposal,
.shared {
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-top: 1px solid var(--line);
  padding-top: 5px;
}
.shared {
  margin-top: 8px;
  display: block;
}
.shared strong {
  color: var(--ink);
}
.proposal:focus-within,
.proposal:hover {
  border-color: var(--teal);
}
header {
  gap: 6px;
  flex-wrap: wrap;
  cursor: pointer;
}
.name {
  color: var(--ink);
  font-size: 14px;
  font-weight: 600;
  padding: 0 3px;
}
.votes {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: var(--teal);
}
.sources {
  flex: 1 1 6em;
  overflow-wrap: anywhere;
}
.adopt {
  color: var(--teal);
  min-height: 28px;
  padding: 0 10px;
}
.full-toggle {
  gap: 4px;
}
.full-toggle input {
  width: 14px;
  height: 14px;
}
.reference,
.missing {
  padding: 2px 6px;
  min-height: 24px;
  align-self: flex-start;
}
.reference {
  color: var(--teal);
}
.comparison {
  margin-top: 8px;
  background: var(--soft);
  color: var(--teal);
  padding: 2px 8px;
  border-radius: 5px;
}
.comparing .sources {
  flex-basis: 100%;
}
.comparing .adopt {
  margin-left: auto;
}
@container (max-width:440px) {
  .sources {
    order: 1;
    flex-basis: 100%;
    padding-left: 3px;
  }
  .full-toggle {
    margin-left: auto;
  }
  .comparing .full-toggle {
    margin-left: 0;
  }
  .plans {
    gap: 6px;
  }
}
</style>
