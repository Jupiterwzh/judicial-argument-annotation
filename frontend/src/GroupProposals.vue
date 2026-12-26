<script setup lang="ts">
import type { GroupView, Proposal } from './core/adjudication'
import type { Segment } from './core'
import ToolButton from './ToolButton.vue'

const { group, locked, disabled } = defineProps<{
  group: GroupView
  locked: boolean
  disabled: boolean
}>()
const emit = defineEmits<{
  adopt: [proposal: Proposal]
  preview: [proposal?: Proposal, pin?: boolean]
  locate: [item: Segment]
}>()
function hover(event: PointerEvent, plan?: Proposal) {
  if (!disabled && event.pointerType === 'mouse') emit('preview', plan)
}
</script>

<template>
  <div v-for="({ item, names }, i) in group.shared" :key="item.id" class="shared">
    <strong>共享条目 {{ i + 1 }}</strong> · 方案 {{ names.join('、') }}
    <slot :item="item" :state="group.choices.get(item.id)!" />
  </div>
  <div class="plans">
    <section
      v-for="{ plan, selected, reason } in group.options"
      :key="plan.name"
      class="proposal"
      :class="{ unavailable: !group.confirmed && reason, adopted: !group.confirmed && selected }"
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
          >{{ plan.sources.length }}/{{ group.total }} 人</span
        >
        <span class="sources" @click="!disabled && emit('preview', plan, true)">{{
          plan.sources.join('、')
        }}</span>
        <ToolButton
          v-if="!group.confirmed && group.candidates.length > 1"
          class="outline adopt"
          :label="(selected ? '取消采纳' : '采纳') + plan.sources.join('、')"
          :hint="selected ? '移除本方案的全部条目，包括共享条目' : '补齐本方案的全部条目'"
          :disabled-reason="reason"
          :aria-description="reason || undefined"
          :explain-on-click="!!reason"
          :disabled="locked"
          @click="emit('adopt', plan)"
          >{{ selected ? '取消采纳' : '采纳' }}</ToolButton
        >
      </header>
      <template v-for="item in plan.items" :key="item.id">
        <button
          v-if="group.sharedNumbers.has(item.id)"
          class="reference"
          :disabled="disabled"
          @click="emit('locate', item)"
          >含共享条目 {{ group.sharedNumbers.get(item.id) }}</button
        >
        <slot v-else :item="item" :state="group.choices.get(item.id)!" />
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
.proposal {
  display: flex;
  flex-direction: column;
  gap: 4px;
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 6px 8px;
}
.shared {
  margin-top: 8px;
  display: block;
}
.shared strong {
  color: var(--ink);
}
.proposal.unavailable {
  background: #f7f9fb;
}
.unavailable .name,
.unavailable .votes {
  color: var(--gray);
}
.proposal.adopted {
  border-color: #72b8ae;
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
.reference {
  padding: 2px 6px;
  min-height: 24px;
  align-self: flex-start;
  color: var(--teal);
}
@container (max-width:440px) {
  .sources {
    order: 1;
    flex-basis: 100%;
    padding-left: 3px;
  }
  .adopt {
    margin-left: auto;
  }
  .plans {
    gap: 6px;
  }
}
</style>
