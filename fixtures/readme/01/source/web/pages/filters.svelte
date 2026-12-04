<script lang="ts">
  import { getFilters } from '../../core/filter.ts'
  import { openPopup } from '../../core/popup.ts'
  import Button from '../ui/button.svelte'
  import FilterRow from '../ui/filter-row.svelte'
  import Page from '../ui/page.svelte'
</script>

<Page title="Filters">
  <p>These filters run on posts of every feed, after the filters of the feed, its category and its account.</p>
  {#each getFilters({}) as filter (filter.id)}
    <FilterRow {filter} onclick={() => openPopup('filter', { filterId: filter.id })} />
  {/each}
  <Button icon="plus" onclick={() => openPopup('filter', { scope: {} })}>Add filter</Button>
</Page>
