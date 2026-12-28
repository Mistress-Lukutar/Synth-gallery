<script setup lang="ts">
/**
 * TagChip — the single tag display primitive of the SPA.
 *
 * A chip is built from three parts: an optional left colour dot, the tag
 * name in the centre and an optional right part (a count, a remove button or
 * a custom suffix slot). `design` picks the look:
 *
 * - `chip`     solid tinted chip (explicit tags, bulk-modal chips)
 * - `implied`  faded dashed chip (suggested / implied tags)
 * - `compact`  small chip (tag detail header)
 * - `tile`     the /tags list tile with hover/active colour fill
 * - `option`   full-width dropdown suggestion row
 *
 * The colour is passed through `--tag-color`, as every previous chip did.
 */
const props = withDefaults(
  defineProps<{
    name: string
    color?: string | null
    title?: string | null
    design?: 'chip' | 'implied' | 'compact' | 'tile' | 'option'
    /** Left colour dot. */
    dot?: boolean
    /** Right-hand count. */
    count?: number | null
    /** Right-hand remove (×) button. */
    removable?: boolean
    /** Remove glyph: default ×, "cross" for the svg implication delete. */
    removeIcon?: 'times' | 'cross'
    /** Selected highlight (tile). */
    active?: boolean
    /** Pointer cursor + hover affordance. */
    clickable?: boolean
  }>(),
  {
    color: null,
    title: null,
    design: 'chip',
    dot: true,
    count: null,
    removable: false,
    removeIcon: 'times',
    active: false,
    clickable: false,
  },
)
const emit = defineEmits<{ click: []; remove: [] }>()
</script>

<template>
  <span
    class="tag-chip"
    :class="[`tag-chip-${design}`, { active, clickable }]"
    :style="{ '--tag-color': props.color || '#6b7280' }"
    :title="props.title || undefined"
    @click="emit('click')"
  >
    <span v-if="dot" class="tag-chip-dot"></span>
    <span class="tag-chip-name">{{ name }}</span>
    <span v-if="count != null" class="tag-chip-count">{{ count }}</span>
    <button
      v-if="removable"
      type="button"
      class="tag-chip-remove"
      title="Remove"
      @click.stop="emit('remove')"
    >
      <svg
        v-if="removeIcon === 'cross'"
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
      >
        <line x1="18" y1="6" x2="6" y2="18" />
        <line x1="6" y1="6" x2="18" y2="18" />
      </svg>
      <template v-else>&times;</template>
    </button>
    <slot name="suffix"></slot>
  </span>
</template>

<style scoped>
.tag-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 10px 3px 8px;
  background: color-mix(in srgb, var(--tag-color, #6b7280) 8%, transparent);
  color: var(--tag-color, #6b7280);
  border: 1px solid color-mix(in srgb, var(--tag-color, #6b7280) 40%, transparent);
  border-radius: 4px;
  font-size: 13px;
  font-weight: 500;
}

.tag-chip-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--tag-color, #6b7280);
  flex-shrink: 0;
}

.tag-chip-count {
  font-size: 0.6875rem;
  /* Same hue as the chip text, just darker. */
  color: color-mix(in srgb, currentColor 72%, transparent);
  white-space: nowrap;
}

.tag-chip-remove {
  background: none;
  border: none;
  color: inherit;
  cursor: pointer;
  font-size: 16px;
  line-height: 1;
  padding: 0 2px;
  opacity: 0.6;
  display: inline-flex;
  align-items: center;
}

.tag-chip-remove:hover {
  opacity: 1;
}

/* Suggested / implied tags: faded, dashed, italic. */
.tag-chip-implied {
  opacity: 0.5;
  font-style: italic;
  font-size: 0.85em;
  background: transparent;
  border-style: dashed;
}

/* Clickable suggested chips light up on hover like the explicit ones. */
.tag-chip-implied.clickable:hover {
  opacity: 1;
  border-style: solid;
  background: color-mix(in srgb, var(--tag-color, #6b7280) 16%, transparent);
}

/* Small chip (tag detail header). */
.tag-chip-compact {
  font-size: 0.75rem;
  padding: 0.125rem 0.5rem;
}

/* /tags list tile: colour fill on hover / active. */
.tag-chip-tile {
  position: relative;
  overflow: hidden;
  padding: 0.25rem 0.5rem;
  gap: 0.375rem;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 5px;
  color: inherit;
  font-size: 0.8125rem;
}

.tag-chip-tile::before {
  content: '';
  position: absolute;
  inset: 0;
  background: var(--tag-color);
  opacity: 0;
  transition: opacity 0.15s;
  z-index: 0;
}

.tag-chip-tile:hover::before {
  opacity: 0.35;
}

.tag-chip-tile:active::before,
.tag-chip-tile.active::before {
  opacity: 0.2;
}

.tag-chip-tile:hover,
.tag-chip-tile.active {
  border-color: var(--tag-color);
}

.tag-chip-tile > * {
  position: relative;
  z-index: 1;
}

.tag-chip-tile .tag-chip-name {
  font-weight: 500;
}

/* Dropdown suggestion row: count on the left, tag name to its right, both in
   the category colour (as the chips); no leading dot. */
.tag-chip-option {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  text-align: left;
  padding: 0.6rem 1rem;
  border-left: 3px solid transparent;
  background: transparent;
  color: var(--tag-color, #6b7280);
  font: inherit;
  border-top: none;
  border-right: none;
  border-bottom: none;
}

.tag-chip-option:hover {
  background: var(--bg);
  border-left-color: var(--tag-color);
}

.tag-chip-option .tag-chip-dot {
  display: none;
}

.tag-chip-option .tag-chip-count {
  order: -1;
}

.clickable {
  cursor: pointer;
}
</style>