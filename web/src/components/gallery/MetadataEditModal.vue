<script setup lang="ts">
/**
 * Metadata block create/edit modal — Vue port of #png-text-modal: name +
 * content inputs; saving emits the (trimmed) key and the raw value.
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useBackStack } from '../../composables/useBackStack'

const props = defineProps<{
  open: boolean
  mode: 'create' | 'edit'
  initialKey: string
  initialValue: string
  saving: boolean
}>()
const emit = defineEmits<{ close: []; save: [key: string, value: string] }>()

const name = ref('')
const content = ref('')

const nameInput = ref<HTMLInputElement | null>(null)

useBackStack(computed(() => props.open), 'metadata-modal', () => emit('close'))

watch(
  () => props.open,
  (open) => {
    if (open) {
      name.value = props.initialKey
      content.value = props.initialValue
      // Legacy: setTimeout(() => nameInput.focus(), 0)
      nextTick(() => nameInput.value?.focus())
    }
  },
)

function save(): void {
  const key = name.value.trim()
  if (!key) {
    nameInput.value?.focus()
    return
  }
  emit('save', key, content.value)
}
</script>

<template>
  <div v-if="open" id="metadata-modal" class="modal" @click.self="emit('close')">
    <div class="modal-content" style="max-width: 480px;">
      <div class="modal-header">
        <h3 id="metadata-modal-title">{{ mode === 'edit' ? 'Edit Metadata' : 'Add Metadata' }}</h3>
        <button class="btn-close" type="button" @click="emit('close')">&times;</button>
      </div>
      <div class="modal-body">
        <div class="metadata-form-group">
          <label for="metadata-name">Name</label>
          <input
            id="metadata-name"
            v-model="name"
            type="text"
            placeholder="e.g. prompt, workflow..."
            autocomplete="off"
          />
        </div>
        <div class="metadata-form-group">
          <label for="metadata-content">Content</label>
          <textarea id="metadata-content" v-model="content" rows="8" placeholder="Enter value..."></textarea>
        </div>
      </div>
      <div class="modal-actions">
        <button class="btn btn-secondary" type="button" @click="emit('close')">Cancel</button>
        <button class="btn" id="metadata-save-btn" type="button" :disabled="saving" @click="save">Save</button>
      </div>
    </div>
  </div>
</template>