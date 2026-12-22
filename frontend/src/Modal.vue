<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { X } from '@lucide/vue'

defineProps<{ title: string }>()
defineEmits<{ close: [] }>()
const panel = ref<HTMLDialogElement>()
onMounted(() => panel.value!.showModal())
</script>

<template>
  <dialog
    ref="panel"
    :aria-label="title"
    @cancel.prevent="$emit('close')"
    @click.self="$emit('close')"
  >
    <div class="modal">
      <header class="row"
        ><h2>{{ title }}</h2
        ><button class="icon push" aria-label="关闭" @click="$emit('close')"><X /></button
      ></header>
      <div class="modal-content"><slot /></div>
      <footer v-if="$slots.actions" class="row"><slot name="actions" /></footer>
    </div>
  </dialog>
</template>
