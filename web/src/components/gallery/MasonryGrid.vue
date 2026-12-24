<script setup lang="ts">
/**
 * Masonry grid — Vue port of gallery-masonry.js: distributes date-sorted
 * cards into equal columns by estimated height (shortest column wins).
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { GalleryCard } from '../../api/types'
import {
  distributeToColumns,
  getColumnCountForWidth,
  sortCardsByDate,
  type SortMode,
} from '../../composables/useMasonry'
import GalleryItemCard from './GalleryItemCard.vue'

const props = defineProps<{ cards: GalleryCard[]; sortMode: SortMode }>()
const emit = defineEmits<{
  open: [card: GalleryCard]
  'toggle-select': [card: GalleryCard]
}>()

const containerRef = ref<HTMLElement | null>(null)
const width = ref(800)
const naturalSizes = ref(new Map<string, { width: number; height: number }>())

const sorted = computed(() => sortCardsByDate(props.cards, props.sortMode))
const columnCount = computed(() => getColumnCountForWidth(width.value))
const columnWidth = computed(() => width.value / columnCount.value)
const columns = computed(() =>
  distributeToColumns(sorted.value, columnCount.value, columnWidth.value, naturalSizes.value),
)

let resizeTimer: ReturnType<typeof setTimeout> | undefined
let observer: ResizeObserver | undefined

function measure(): void {
  width.value = containerRef.value?.clientWidth || 800
}

onMounted(() => {
  measure()
  observer = new ResizeObserver(() => {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(measure, 150)
  })
  if (containerRef.value) observer.observe(containerRef.value)
})

onBeforeUnmount(() => {
  clearTimeout(resizeTimer)
  observer?.disconnect()
})

function onNaturalSize(id: string, w: number, h: number): void {
  if (!id) return
  const next = new Map(naturalSizes.value)
  next.set(id, { width: w, height: h })
  naturalSizes.value = next
}
</script>

<template>
  <div ref="containerRef" class="gallery">
    <div v-for="(column, ci) in columns" :key="ci" class="gallery-column">
      <GalleryItemCard
        v-for="index in column"
        :key="sorted[index].type === 'album' ? `album-${sorted[index].id}` : sorted[index].id"
        :card="sorted[index]"
        @open="emit('open', $event)"
        @toggle-select="emit('toggle-select', $event)"
        @natural-size="onNaturalSize"
      />
    </div>
  </div>
</template>