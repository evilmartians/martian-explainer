<script lang="ts">
  import { getFeed, setReading } from '../../core/feed.ts'
  import { getFilters } from '../../core/filter.ts'
  import { openPopup } from '../../core/popup.ts'
  import Button from '../ui/button.svelte'
  import FilterRow from '../ui/filter-row.svelte'
  import Popup from '../ui/popup.svelte'
  import Segmented from '../ui/segmented.svelte'

  let { feedId }: { feedId: string } = $props()
  let feed = $derived(getFeed(feedId))
</script>

<Popup title={feed.title}>
  <Segmented value={feed.reading} label="Reading" options={{ now: 'Read now', later: 'Read later' }} onchange={value => setReading(feed.id, value)} />
  <h2>Filters</h2>
  {#each getFilters({ feedId }) as filter (filter.id)}
    <FilterRow {filter} onclick={() => openPopup('filter', { filterId: filter.id })} />
  {/each}
  <Button icon="plus" onclick={() => openPopup('filter', { scope: { feedId } })}>Add filter</Button>
</Popup>
